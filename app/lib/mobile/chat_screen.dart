import 'dart:async';
import 'dart:collection';
import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../bridge/subscription.dart';
import '../editor/mobile/changes_screen.dart';
import '../l10n/app_localizations.dart';
import '../model/action_key.dart';
import '../model/protocol.dart';
import '../src/rust/api/session.dart' show Session;
import '../theme/tokens.dart';
import 'chat_journal.dart';
import 'chat_message.dart';
import 'composer.dart';
import 'connection_line.dart';
import 'first_connection.dart';
import 'fleet.dart';
import 'prompt_card.dart';

class ChatFeed {
  const ChatFeed(this.lines, this.close);

  final Stream<String> lines;
  final Future<void> Function() close;
}

class ChatScreen extends StatefulWidget {
  const ChatScreen({
    super.key,
    required this.fleet,
    required this.session,
    required this.onTerminal,
    this.openChat,
  });

  final Fleet fleet;
  final SessionRef session;
  final VoidCallback onTerminal;
  final Future<ChatFeed> Function(Session?, BigInt?)? openChat;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final _draft = TextEditingController();
  final _command = FocusNode(debugLabel: 'prompt command');
  final _items = Queue<JsonObject>();
  late final ChatJournal _journal;
  List<ChatSend> _queued = const [];
  Timer? _draftTimer;
  String _savedDraft = '';
  bool _ready = false;
  bool _writingDraft = false;
  bool _movingToQueue = false;
  bool _storageError = false;
  final _hidden = <(String, int)>{};
  StreamSubscription<String>? _subscription;
  ChatFeed? _feed;
  Session? _native;
  BigInt? _cursor;
  int _generation = 0;
  bool _online = false;
  bool _sending = false;
  bool _answering = false;
  String? _answerError;
  int? _replyError;

  Fleet get _fleet => widget.fleet;
  SessionRef get _ref => widget.session;
  TermInfo get _term =>
      _fleet.machines[_ref.machineId]?.terms[_ref.term.id] ?? _ref.term;
  bool get _focusCommand =>
      _ref.term.status == AgentStatus.blocked && _ref.term.prompt != null;

  @override
  void initState() {
    super.initState();
    _journal = ChatJournal(_fleet.store.appDir, _ref.key);
    _fleet.addListener(_changed);
    _changed();
    unawaited(_loadJournal());
  }

  void _changed() {
    final term = _term;
    _hidden.removeWhere(
      (key) => term.status != AgentStatus.blocked || key.$2 != term.statusSeq,
    );
    final online = _fleet.online(_ref.machineId);
    final native = _fleet.machines[_ref.machineId]?.session;
    if (online != _online || !identical(native, _native)) {
      _online = online;
      _native = native;
      final previous = _closeFeed();
      if (online) {
        unawaited(_subscribe(previous, ++_generation, native));
        unawaited(_drain());
      }
    }
    if (mounted) setState(() {});
  }

  Future<void> _closeFeed() async {
    _generation++;
    final listener = _subscription;
    final feed = _feed;
    _subscription = null;
    _feed = null;
    await listener?.cancel();
    await feed?.close();
  }

  Future<void> _subscribe(
    Future<void> previous,
    int generation,
    Session? session,
  ) async {
    try {
      await previous;
      if (!mounted || generation != _generation) return;
      final feed = await (widget.openChat ?? _nativeFeed)(session, _cursor);
      if (!mounted || generation != _generation) {
        await feed.close();
        return;
      }
      _feed = feed;
      _subscription = feed.lines.listen(
        _receive,
        onError: (Object _) {
          if (mounted && generation == _generation) {
            setState(
              () =>
                  _answerError = AppLocalizations.of(context)
                      .m2_history_unavailable,
            );
          }
        },
      );
    } on Exception {
      if (mounted && generation == _generation) {
        setState(
          () =>
              _answerError = AppLocalizations.of(context)
                  .m2_history_unavailable,
        );
      }
    }
  }

  Future<ChatFeed> _nativeFeed(Session? session, BigInt? cursor) async {
    final lines = session == null
        ? const Stream<String>.empty()
        : subscriptionLines(
            () => session.chat(id: _ref.term.id, cursor: cursor),
          );
    return ChatFeed(lines, () async {});
  }

  void _receive(String line) {
    final event = jsonDecode(line) as JsonObject;
    switch (event['type']) {
      case 'reset':
        setState(() {
          _items.clear();
          _cursor = null;
        });
      case 'entry':
        final item = event['item'] as JsonObject;
        setState(() {
          _cursor = BigInt.from(event['cursor'] as int);
          _items.addLast(item);
          if (_items.length > 200) _items.removeFirst();
        });
        final preview = item['text'] as String? ?? item['summary'] as String?;
        if (preview != null) {
          _fleet.cachePreview(_ref, preview.split('\n').first);
        }
    }
  }

  Future<void> _call(String method, [JsonObject params = const {}]) async {
    final connected = _fleet.machines[_ref.machineId];
    if (connected == null) throw const RpcFailure(-32004, 'unavailable');
    await connected.call(method, {'id': _ref.term.id, ...params});
  }

  void _hidePrompt(Prompt prompt, int statusSeq) {
    if (mounted &&
        _term.status == AgentStatus.blocked &&
        _term.statusSeq == statusSeq) {
      setState(() => _hidden.add((prompt.fingerprint, statusSeq)));
    }
  }

  Future<void> _answer(Prompt prompt, int index, int statusSeq) async {
    final copy = AppLocalizations.of(context);
    setState(() {
      _answering = true;
      _answerError = null;
    });
    try {
      await _call('prompt.answer', {
        'index': index,
        'expect': prompt.fingerprint,
      });
      _hidePrompt(prompt, statusSeq);
    } on RpcFailure catch (error) {
      if (!mounted) return;
      if (error.code == -32012) {
        _hidePrompt(prompt, statusSeq);
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(copy.m2_card_changed)));
      } else {
        setState(() => _answerError = copy.common_send_failed);
      }
    } on Exception {
      if (mounted) setState(() => _answerError = copy.common_send_failed);
    } finally {
      if (mounted) setState(() => _answering = false);
    }
  }

  Future<void> _stop() async {
    final copy = AppLocalizations.of(context);
    try {
      await _fleet.call(_ref, 'send');
    } on Exception {
      if (mounted) setState(() => _answerError = copy.common_send_failed);
    }
  }

  Future<void> _loadJournal() async {
    try {
      final saved = await _journal.read();
      if (!mounted) return;
      setState(() {
        _queued = saved.sends;
        _draft.text = _savedDraft = saved.draft;
        _ready = true;
      });
      _draft.addListener(_draftChanged);
      unawaited(_drain());
    } catch (_) {
      if (mounted) setState(() => _storageError = true);
    }
  }

  void _draftChanged() {
    if (_draftTimer != null ||
        _writingDraft ||
        _movingToQueue ||
        _draft.text == _savedDraft) {
      return;
    }
    _draftTimer = Timer(const Duration(milliseconds: 350), () {
      _draftTimer = null;
      unawaited(_saveDraft());
    });
  }

  Future<void> _saveDraft() async {
    final text = _draft.text;
    if (text == _savedDraft || utf8.encode(text).length > chatTextLimit) return;
    _writingDraft = true;
    try {
      await _journal.change((state) => state.draft = text);
      if (mounted) {
        setState(() {
          _savedDraft = text;
          _storageError = false;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _storageError = true);
    } finally {
      _writingDraft = false;
      if (mounted && _draft.text != text) _draftChanged();
    }
  }

  Future<void> _send() async {
    final text = _draft.text;
    if (!_ready || _sending || text.trim().isEmpty) return;
    if (utf8.encode(text).length > chatTextLimit ||
        _queued.length >= chatQueueLimit) {
      setState(() => _replyError = -1);
      return;
    }
    final send = ChatSend(ActionKey().requestId, text);
    _draftTimer?.cancel();
    _draftTimer = null;
    _movingToQueue = true;
    setState(() {
      _sending = true;
      _replyError = null;
    });
    try {
      final saved = await _journal.change((state) {
        if (state.sends.length >= chatQueueLimit) {
          throw StateError('Chat queue is full');
        }
        state.sends.add(send);
        state.draft = '';
      });
      if (!mounted) return;
      setState(() {
        _queued = saved.sends;
        _savedDraft = '';
        _storageError = false;
        if (_draft.text == text) _draft.clear();
      });
      _movingToQueue = false;
      _draftChanged();
      await _drainQueued(restoreOnRejection: send.id);
    } catch (_) {
      if (mounted) setState(() => _storageError = true);
    } finally {
      _movingToQueue = false;
      if (mounted) {
        setState(() => _sending = false);
        _draftChanged();
      }
    }
  }

  Future<void> _drain() async {
    if (!_ready || _sending || _queued.isEmpty || !_online) return;
    setState(() => _sending = true);
    try {
      await _drainQueued();
    } catch (_) {
      if (mounted) setState(() => _storageError = true);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _drainQueued({String? restoreOnRejection}) async {
    while (mounted && _online && _queued.isNotEmpty) {
      final send = _queued.first;
      if (send.state != ChatSendState.queued) return;
      final machine = _fleet.machines[_ref.machineId];
      if (machine == null) return;
      var claimed = false;
      final pending = await _journal.change((state) {
        final index = state.sends.indexWhere((item) => item.id == send.id);
        if (index < 0 || state.sends[index].state != ChatSendState.queued) {
          return;
        }
        state.sends[index] = send.withState(ChatSendState.sending);
        claimed = true;
      });
      if (mounted) setState(() => _queued = pending.sends);
      if (!claimed) return;
      final outcome =
          mounted &&
              _online &&
              identical(machine, _fleet.machines[_ref.machineId])
          ? await _submit(machine.call, send)
          : (ChatSendState.queued, null);
      final settled = await _settle(send, outcome, restoreOnRejection);
      if (mounted) setState(() => _queued = settled.sends);
      if (outcome.$1 != null) return;
    }
  }

  Future<(ChatSendState?, int?)> _submit(JsonRpc call, ChatSend send) async {
    try {
      final reply = await call('chat.reply', {
        'id': _ref.term.id,
        'text': send.text,
      });
      // Legacy chat.reply returns an empty object after writing to the holder.
      // Keep holder admission interpretation here when chat adopts confirmed input.
      return reply.isEmpty ? (null, null) : (ChatSendState.unconfirmed, null);
    } on RpcFailure catch (failure) {
      return switch (failure.message) {
        'terminal_input_queue_full' ||
        'terminal_input_closed' => (ChatSendState.rejected, failure.code),
        _ => switch (failure.code) {
          -32015 ||
          -32602 ||
          -32001 ||
          -32004 => (ChatSendState.rejected, failure.code),
          _ => (ChatSendState.unconfirmed, null),
        },
      };
    } catch (_) {
      return (ChatSendState.unconfirmed, null);
    }
  }

  Future<ChatJournalState> _settle(
    ChatSend send,
    (ChatSendState?, int?) outcome,
    String? restoreOnRejection,
  ) async {
    final (status, error) = outcome;
    var restored = false;
    final saved = await _journal.change((state) {
      final index = state.sends.indexWhere((item) => item.id == send.id);
      if (index < 0) return;
      if (status == null) {
        state.sends.removeAt(index);
      } else if (status == ChatSendState.rejected &&
          send.id == restoreOnRejection &&
          mounted &&
          _draft.text.isEmpty &&
          state.draft.isEmpty) {
        state.draft = send.text;
        state.sends.removeAt(index);
        restored = true;
      } else {
        state.sends[index] = send.withState(status);
      }
    });
    if (mounted && status == ChatSendState.rejected) {
      setState(() {
        _replyError = error;
        if (restored && _draft.text.isEmpty) {
          _draft.text = _savedDraft = send.text;
        }
      });
    }
    return saved;
  }

  ChatSend? get _firstSend => _queued.firstOrNull;

  Future<void> _recoverSend(ChatSend send) async {
    final copy = AppLocalizations.of(context);
    final action = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(
          send.state == ChatSendState.rejected
              ? copy.m2_delivery_rejected
              : copy.m2_delivery_unconfirmed,
        ),
        content: SizedBox(
          width: 440,
          child: SingleChildScrollView(child: SelectableText(send.text)),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(copy.common_close),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, 'copy'),
            child: Text(copy.m2_delivery_copy),
          ),
          TextButton(
            onPressed: () => Navigator.pop(context, 'remove'),
            child: Text(copy.m2_delivery_remove),
          ),
        ],
      ),
    );
    if (!mounted || action == null) return;
    try {
      if (action == 'copy') {
        await Clipboard.setData(ClipboardData(text: send.text));
        return;
      }
      final saved = await _journal.change((state) {
        state.sends.removeWhere((item) => item.id == send.id);
      });
      if (mounted) {
        setState(() => _queued = saved.sends);
        unawaited(_drain());
      }
    } catch (_) {
      if (mounted) setState(() => _storageError = true);
    }
  }

  @override
  void dispose() {
    _fleet.removeListener(_changed);
    _draftTimer?.cancel();
    _draft.removeListener(_draftChanged);
    if (_ready && !_movingToQueue) unawaited(_saveDraft());
    unawaited(_closeFeed());
    _draft.dispose();
    _command.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final term = _term;
    final prompt = term.status == AgentStatus.blocked ? term.prompt : null;
    final showPrompt =
        prompt != null &&
        !_hidden.contains((prompt.fingerprint, term.statusSeq));
    final machine = _fleet.store[_ref.machineId];
    final details = [
      ?_ref.space,
      if (machine != null) _fleet.store.nameOf(machine),
    ].join(' · ');
    return Scaffold(
      appBar: AppBar(
        title: _focusCommand ? Text(_ref.title) : MobileTitle(_ref.title),
        actions: [
          if (term.status == AgentStatus.blocked)
            Flexible(
              child: Text(
                copy.common_status_blocked,
                style: KrillType.mobileMeta.copyWith(
                  color: KrillColors.statusBlocked,
                ),
                maxLines: 2,
              ),
            ),
          PopupMenuButton<String>(
            tooltip: copy.common_more,
            onSelected: (action) {
              if (action == 'changes') {
                openChanges(context, widget.fleet, _ref, term.cwd);
              } else if (action == 'terminal') {
                widget.onTerminal();
              } else {
                _reclaim();
              }
            },
            itemBuilder: (_) => [
              changesMenuItem(copy, term.cwd),
              PopupMenuItem(
                value: 'terminal',
                child: Text(copy.m2_menu_terminal),
              ),
              PopupMenuItem(
                value: 'restore',
                enabled: _online,
                child: Text(copy.m1_row_restore),
              ),
            ],
          ),
        ],
      ),
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (details.isNotEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: KrillSpace.mobileEdge,
                ),
                child: Text(details, style: KrillType.mobileMeta),
              ),
            Expanded(child: _history(copy)),
            if (showPrompt)
              Flexible(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.symmetric(
                    horizontal: KrillSpace.mobileEdge,
                  ),
                  child: PromptCard(
                    prompt: prompt,
                    agent: _agentName(term.agent),
                    commandFocus: _command,
                    focusCommand: _focusCommand,
                    sending: _answering,
                    onAnswer: _online && !_answering
                        ? (index) => _answer(prompt, index, term.statusSeq)
                        : null,
                    onLater: () => _hidePrompt(prompt, term.statusSeq),
                    onStop: _online ? _stop : null,
                    onTerminal: widget.onTerminal,
                  ),
                ),
              ),
            if (_answerError case final error?)
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: KrillSpace.mobileEdge,
                ),
                child: Text(error, style: KrillType.mobileMeta),
              ),
            ConnectionLine(fleet: _fleet, machineId: _ref.machineId),
            if (_firstSend case final send?
                when !_sending && send.state != ChatSendState.queued)
              TextButton(
                onPressed: () => unawaited(_recoverSend(send)),
                child: Text(
                  send.state == ChatSendState.rejected
                      ? copy.m2_delivery_rejected
                      : copy.m2_delivery_unconfirmed,
                ),
              ),
            Composer(
              controller: _draft,
              enabled: _ready && !_movingToQueue,
              onSend: !_ready || _sending ? null : _send,
              queued: !_sending && _firstSend?.state == ChatSendState.queued,
              error: _storageError
                  ? copy.m2_journal_error
                  : switch (_replyError) {
                      null => null,
                      -32015 => copy.m2_reply_pending,
                      _ =>
                        '${copy.common_send_failed} · ${copy.m2_send_error_body}',
                    },
            ),
          ],
        ),
      ),
    );
  }

  Widget _history(AppLocalizations copy) {
    if (_items.isEmpty) return Center(child: Text(copy.m2_empty_title));
    final items = _items.toList(growable: false);
    return ListView.builder(
      reverse: true,
      padding: const EdgeInsets.all(KrillSpace.mobileEdge),
      itemCount: math.min(items.length, 200) + 1,
      itemBuilder: (_, index) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: index == items.length
            ? Text(copy.m2_history_terminal, style: KrillType.mobileMeta)
            : ChatMessage(item: items[items.length - 1 - index]),
      ),
    );
  }

  Future<void> _reclaim() async {
    final copy = AppLocalizations.of(context);
    try {
      await _fleet.call(_ref, 'term.size.reclaim');
    } on Exception {
      if (mounted) setState(() => _answerError = copy.m1_row_restore_failed);
    }
  }
}

String _agentName(String? agent) => switch (agent?.toLowerCase()) {
  'claude' => 'Claude',
  'codex' => 'Codex',
  _ => agent ?? '',
};
