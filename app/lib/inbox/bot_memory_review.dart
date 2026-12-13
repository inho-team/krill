import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/action_key.dart';
import '../model/event_filter.dart';
import '../model/protocol.dart';
import '../model/rpc_text.dart';
import '../theme/tokens.dart';
import 'review_frame.dart';

typedef _BotMemory = ({String bot, String? broken, List<JsonObject> proposals});

class BotMemoryReview extends StatefulWidget {
  const BotMemoryReview({
    super.key,
    required this.call,
    required this.raw,
    this.brokenBot,
    this.inboxId,
    this.header,
  });

  final JsonRpc call;
  final Stream<JsonObject> raw;
  final String? brokenBot;
  final int? inboxId;
  final Widget? header;

  @override
  State<BotMemoryReview> createState() => _BotMemoryReviewState();
}

class _BotMemoryReviewState extends State<BotMemoryReview> {
  StreamSubscription<JsonObject>? _events;
  Object _binding = Object();
  Object? _read;
  Object? _readError;
  Object? _sendError;
  bool _sending = false;
  bool _refreshAfterSend = false;
  List<_BotMemory> _groups = [];
  final Map<int, String> _selected = {};
  final Map<int, JsonObject> _resolved = {};

  bool get _canEdit => !_sending && _read == null && _readError == null;

  Iterable<int> get _eligible sync* {
    for (final group in _groups) {
      if (group.broken != null) continue;
      for (final proposal in group.proposals) {
        final id = proposal['id'] as int;
        if (proposal['status'] == 'pending' && !_resolved.containsKey(id)) {
          yield id;
        }
      }
    }
  }

  @override
  void initState() {
    super.initState();
    _listen();
    unawaited(_reload());
  }

  @override
  void didUpdateWidget(covariant BotMemoryReview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.raw != widget.raw || oldWidget.inboxId != widget.inboxId) {
      unawaited(_events?.cancel());
      _listen();
    }
    if (oldWidget.call != widget.call ||
        oldWidget.raw != widget.raw ||
        oldWidget.inboxId != widget.inboxId ||
        oldWidget.brokenBot != widget.brokenBot) {
      _binding = Object();
      _groups = [];
      _selected.clear();
      _resolved.clear();
      _sendError = null;
      _sending = false;
      _refreshAfterSend = false;
      unawaited(_reload());
    }
  }

  @override
  void dispose() {
    unawaited(_events?.cancel());
    super.dispose();
  }

  void _listen() {
    _events = eventsOf(widget.raw, const {'inbox'}).listen((event) {
      if (widget.inboxId != null && event['id'] != widget.inboxId) return;
      if (_sending) {
        _refreshAfterSend = true;
      } else {
        unawaited(_reload());
      }
    });
  }

  Future<_BotMemory> _show(JsonRpc call, String bot) async {
    final data = await call('bots.memory_show', {
      'key': ActionKey().wireKey(),
      'bot': bot,
    });
    return (
      bot: bot,
      broken: data['broken'] as String?,
      proposals: List<JsonObject>.from(data['pending'] as List),
    );
  }

  Future<void> _reload() async {
    final read = Object();
    final call = widget.call;
    setState(() {
      _read = read;
      _readError = null;
    });
    try {
      final List<_BotMemory> groups;
      if (widget.brokenBot case final bot?) {
        groups = [await _show(call, bot)];
      } else {
        final data = await call('bots.bot_list', {'include_archived': false});
        if (!mounted || _read != read) return;
        final bots = (data['bots'] as List).cast<JsonObject>();
        groups = await Future.wait([
          for (final bot in bots)
            if (bot['archived_at'] == null) _show(call, bot['name'] as String),
        ]);
      }
      if (!mounted || _read != read) return;
      final previous = {
        for (final group in _groups) group.bot: group.proposals,
      };
      setState(() {
        _read = null;
        _groups = [
          for (final group in groups)
            (
              bot: group.bot,
              broken: group.broken,
              proposals: {
                for (final proposal in previous[group.bot] ?? <JsonObject>[])
                  if (_resolved.containsKey(proposal['id']))
                    proposal['id']: proposal,
                for (final proposal in group.proposals)
                  proposal['id']: proposal,
              }.values.toList(),
            ),
        ];
        final eligible = _eligible.toSet();
        _selected.removeWhere((id, _) => !eligible.contains(id));
      });
    } catch (error) {
      if (!mounted || _read != read) return;
      setState(() {
        _read = null;
        _readError = error;
      });
    }
  }

  Future<void> _send() async {
    if (!_canEdit) return;
    final decisions = [
      for (final id in _eligible)
        if (_selected[id] case final pick?) [id, pick],
    ];
    if (decisions.isEmpty) return;
    final binding = _binding;
    setState(() {
      _sending = true;
      _sendError = null;
    });
    try {
      final data = await callOnceJson(
        widget.call,
        'bots.memory_decide',
        (key) => {'key': key.wireKey(), 'decisions': decisions},
      );
      if (!mounted || _binding != binding) return;
      final proposals = (data['proposals'] as List).cast<JsonObject>();
      setState(() {
        for (final proposal in proposals) {
          final id = proposal['id'] as int;
          _resolved[id] = proposal;
          _selected.remove(id);
        }
      });
    } catch (error) {
      if (!mounted || _binding != binding) return;
      setState(() => _sendError = error);
    } finally {
      if (mounted && _binding == binding) {
        setState(() => _sending = false);
        if (_refreshAfterSend) {
          _refreshAfterSend = false;
          unawaited(_reload());
        }
      }
    }
  }

  static const _actionStyle = ButtonStyle(
    minimumSize: WidgetStatePropertyAll(Size.square(KrillSizes.touchMin)),
    visualDensity: VisualDensity.standard,
  );

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final error = _readError ?? _sendError;
    final banner = error == null
        ? null
        : Semantics(
            liveRegion: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(rpcText(l10n, error), style: KrillType.uiBody),
                if (_readError != null)
                  TextButton(
                    style: _actionStyle,
                    onPressed: _reload,
                    child: Text(l10n.common_retry),
                  ),
              ],
            ),
          );
    final groups = _groups.where((group) => group.proposals.isNotEmpty);
    final loading = _groups.isEmpty && _read != null;
    if (widget.brokenBot != null) {
      final broken = _groups.firstOrNull?.broken;
      return ListView(
        padding: const EdgeInsets.all(KrillSpace.mobileEdge),
        children: [
          ?banner,
          if (loading)
            Text(l10n.review_memory_loading, style: KrillType.uiBody)
          else if (broken != null)
            Text(l10n.review_memory_broken(broken), style: KrillType.uiBody)
          else if (error == null)
            Text(l10n.review_memory_repaired, style: KrillType.uiBody),
        ],
      );
    }
    final header =
        widget.header ??
        Text(l10n.review_memory_heading, style: KrillType.uiTitle);
    final items = <Widget>[
      if (loading)
        Text(l10n.review_memory_loading, style: KrillType.uiBody)
      else if (groups.isEmpty && error == null)
        Text(l10n.review_memory_empty, style: KrillType.uiBody),
      for (final group in groups) ...[
        Padding(
          padding: const EdgeInsets.only(top: KrillSpace.paneGap),
          child: Text(l10n.inbox_bot(group.bot), style: KrillType.uiLabel),
        ),
        if (group.broken case final reason?)
          Text(l10n.review_memory_broken(reason), style: KrillType.uiBody),
        for (final proposal in group.proposals)
          _proposalRow(
            l10n,
            _resolved[proposal['id']] ?? proposal,
            enabled: _canEdit && group.broken == null,
          ),
      ],
    ];
    if (groups.isEmpty) {
      return ListView(
        padding: const EdgeInsets.all(KrillSpace.mobileEdge),
        children: [header, ?banner, ...items],
      );
    }
    final eligible = _eligible.toList();
    return ReviewFrame(
      header: header,
      banner: banner,
      items: items,
      secondary: TextButton(
        style: _actionStyle,
        onPressed: _canEdit && eligible.isNotEmpty
            ? () => setState(() {
                for (final id in eligible) {
                  _selected[id] = 'approve';
                }
              })
            : null,
        child: Text(l10n.review_memory_approve_all),
      ),
      primary: FilledButton(
        style: _actionStyle,
        onPressed: _canEdit && _selected.isNotEmpty ? _send : null,
        child: Text(l10n.review_memory_send(_selected.length)),
      ),
    );
  }

  Widget _proposalRow(
    AppLocalizations l10n,
    JsonObject proposal, {
    required bool enabled,
  }) {
    final id = proposal['id'] as int;
    final section = switch (proposal['section']) {
      'pref' => l10n.review_memory_pref,
      'process' => l10n.review_memory_process,
      _ => proposal['section'] as String,
    };
    final op = switch (proposal['op']) {
      'add' => l10n.review_memory_add,
      'replace' => l10n.review_memory_replace,
      'remove' => l10n.review_memory_remove,
      _ => proposal['op'] as String,
    };
    final status = switch (proposal['status']) {
      'approved' => l10n.review_memory_approved,
      'rejected' => l10n.review_memory_rejected,
      'conflict' => l10n.review_memory_conflict,
      _ => null,
    };
    return Padding(
      key: ValueKey(id),
      padding: const EdgeInsets.symmetric(vertical: KrillSpace.rowGap),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: KrillSpace.rowGap,
        children: [
          const Divider(height: KrillSizes.border),
          Text('$section · $op', style: KrillType.uiMeta),
          if (proposal['target_text'] case final String oldLine)
            Text(
              oldLine,
              style: KrillType.uiBody.copyWith(
                color: KrillColors.textMuted,
                decoration: TextDecoration.lineThrough,
              ),
            ),
          if (proposal['text'] case final String newLine)
            Text(newLine, style: KrillType.uiBody),
          if (proposal['status'] == 'pending')
            Wrap(
              spacing: KrillSpace.rowGap,
              children: [
                _choice(id, 'approve', l10n.review_memory_approve, enabled),
                _choice(id, 'reject', l10n.review_memory_reject, enabled),
              ],
            )
          else if (status != null)
            Semantics(
              liveRegion: true,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(status, style: KrillType.uiLabel),
                  if (proposal['status'] == 'conflict' &&
                      proposal['reason'] is String)
                    Text(proposal['reason'] as String, style: KrillType.uiBody),
                ],
              ),
            ),
        ],
      ),
    );
  }

  Widget _choice(int id, String value, String label, bool enabled) =>
      ChoiceChip(
        label: Text(label),
        selected: _selected[id] == value,
        showCheckmark: true,
        materialTapTargetSize: MaterialTapTargetSize.padded,
        visualDensity: VisualDensity.standard,
        onSelected: enabled
            ? (selected) => setState(() {
                if (selected) {
                  _selected[id] = value;
                } else {
                  _selected.remove(id);
                }
              })
            : null,
      );
}
