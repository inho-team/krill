import 'dart:async';

import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/action_key.dart';
import '../model/protocol.dart';
import '../model/rpc_text.dart';
import '../src/rust/api/inbox/views.dart';
import '../src/rust/api/watch/event.dart';
import '../theme/tokens.dart';
import '../widgets/status_mark.dart';
import 'bot_memory_review.dart';
import 'decision_review.dart';
import 'inbox_model.dart';
import 'wiki_batch_review.dart';

class InboxDetail extends StatefulWidget {
  const InboxDetail({
    super.key,
    required this.item,
    required this.rpc,
    required this.events,
    this.phone = false,
  });

  final InboxItemView item;
  final SessionRpc rpc;
  final Stream<WatchEvent> events;
  final bool phone;

  @override
  State<InboxDetail> createState() => _InboxDetailState();
}

class _InboxDetailState extends State<InboxDetail> {
  late InboxItemView _item = widget.item;
  late StreamSubscription<WatchEvent> _events;
  Object? _request;
  Object? _mutation;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _listen();
    unawaited(_reload());
  }

  void _listen() {
    _events = widget.events.listen((event) {
      if (event case WatchEvent_Inbox(:final id) when id == _item.id) {
        unawaited(_reload());
      }
    });
  }

  @override
  void didUpdateWidget(covariant InboxDetail oldWidget) {
    super.didUpdateWidget(oldWidget);
    final connectionChanged =
        oldWidget.rpc != widget.rpc || oldWidget.events != widget.events;
    if (oldWidget.events != widget.events) {
      unawaited(_events.cancel());
      _listen();
    }
    if (connectionChanged || oldWidget.item.id != widget.item.id) {
      _item = widget.item;
      _error = null;
      _mutation = null;
      unawaited(_reload());
    }
  }

  Future<void> _reload() async {
    final request = Object();
    _request = request;
    try {
      final item = await widget.rpc(
        (session) =>
            session.inboxShow(requestId: ActionKey().requestId, id: _item.id),
      );
      if (!identical(_request, request)) return;
      setState(() {
        _item = item;
        _error = null;
      });
    } catch (error) {
      if (!identical(_request, request)) return;
      setState(() => _error = error);
    }
  }

  Future<void> _done() async {
    if (_mutation != null || _item.doneAt != null) return;
    final mutation = Object();
    setState(() {
      _mutation = mutation;
      _error = null;
    });
    try {
      final completed = await markInboxDone(widget.rpc, _item);
      if (!identical(_mutation, mutation)) return;
      _request = null;
      setState(() {
        _item = completed;
        _mutation = null;
        _error = null;
      });
    } catch (error) {
      if (!identical(_mutation, mutation)) return;
      setState(() {
        _mutation = null;
        _error = error;
      });
    }
  }

  Future<void> _resolveWikiEdit({required bool revert}) async {
    final item = _item;
    if (_mutation != null || item.doneAt != null || item.wikiEditId == null) {
      return;
    }
    final mutation = Object();
    setState(() {
      _mutation = mutation;
      _error = null;
    });
    try {
      final copy = AppLocalizations.of(context);
      if (revert) {
        final confirmed = await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
            content: Text(copy.wiki_edit_revert_confirm),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context, false),
                child: Text(copy.editor_cancel),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(context, true),
                child: Text(copy.wiki_edit_revert),
              ),
            ],
          ),
        );
        if (!identical(_mutation, mutation) || confirmed != true) return;
      }
      await resolveWikiEdit(widget.rpc, item, revert: revert);
      if (identical(_mutation, mutation)) await _reload();
    } catch (error) {
      if (identical(_mutation, mutation)) setState(() => _error = error);
    } finally {
      if (identical(_mutation, mutation)) setState(() => _mutation = null);
    }
  }

  Widget _editActions(AppLocalizations copy) => Wrap(
    alignment: WrapAlignment.end,
    spacing: KrillSpace.rowGap,
    children: [
      TextButton(
        onPressed: _mutation == null
            ? () => _resolveWikiEdit(revert: true)
            : null,
        child: Text(copy.wiki_edit_revert),
      ),
      FilledButton(
        onPressed: _mutation == null
            ? () => _resolveWikiEdit(revert: false)
            : null,
        child: Text(copy.wiki_edit_keep),
      ),
    ],
  );

  @override
  void dispose() {
    _request = null;
    _mutation = null;
    unawaited(_events.cancel());
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => switch (_item.kind) {
    'wiki_batch' when _item.wikiBatch != null => WikiBatchReview(
      batch: _item.wikiBatch!,
      rpc: widget.rpc,
      events: widget.events,
      header: _reviewHeader(context),
      phone: widget.phone,
    ),
    'bot_memory' => BotMemoryReview(
      rpc: widget.rpc,
      events: widget.events,
      inboxId: _item.id,
      header: _reviewHeader(context),
    ),
    'bot_memory_broken' when _item.bot != null => BotMemoryReview(
      rpc: widget.rpc,
      events: widget.events,
      inboxId: _item.id,
      brokenBot: _item.bot,
    ),
    'decision' when _item.decisionId != null => DecisionReview(
      decision: _item.decisionId!,
      rpc: widget.rpc,
      events: widget.events,
      header: _reviewHeader(context),
    ),
    'wiki_batch' ||
    'bot_memory_broken' ||
    'decision' => _buildSummary(context, allowDone: false),
    _ => _buildSummary(context, allowDone: true),
  };

  Widget _reviewHeader(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final time = DateFormat.yMMMd(l10n.localeName)
        .add_jm()
        .format(DateTime.fromMillisecondsSinceEpoch(_item.createdAt));
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(_item.title, style: KrillType.uiTitle),
        Text(
          [
            if (_item.bot case final bot?) l10n.inbox_bot(bot),
            time,
          ].join(' · '),
          style: KrillType.uiMeta,
        ),
      ],
    );
  }

  Widget _buildSummary(BuildContext context, {required bool allowDone}) {
    final l10n = AppLocalizations.of(context);
    final references = [
      if (_item.bot case final bot?) l10n.inbox_bot(bot),
      if (_item.ticketId case final id?) l10n.inbox_ticket(id),
      if (_item.jobId case final id?) l10n.inbox_job(id),
      if (_item.agendaId case final id?) l10n.inbox_agenda(id),
      if (_item.messageId case final id?) l10n.inbox_message(id),
    ];
    final error = _error;
    final action = _item.doneAt == null && _item.wikiEditId != null
        ? _editActions(l10n)
        : _item.doneAt == null && !_item.needsReview && allowDone
        ? Align(
            alignment: AlignmentDirectional.centerEnd,
            child: FilledButton(
              style: FilledButton.styleFrom(
                minimumSize: const Size.square(KrillSizes.touchMin),
                visualDensity: VisualDensity.standard,
              ),
              onPressed: _mutation == null ? _done : null,
              child: Text(l10n.inbox_done),
            ),
          )
        : null;
    final summary = ListView(
      padding: const EdgeInsets.all(KrillSpace.mobileEdge),
      children: [
        Text(_item.title, style: KrillType.uiTitle),
        if (references.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(top: KrillSpace.rowGap),
            child: Text(references.join(' · '), style: KrillType.uiMeta),
          ),
        if (_item.body.isNotEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(vertical: KrillSpace.paneGap),
            child: SelectableText(_item.body, style: KrillType.uiBody),
          ),
        if (_item.doneAt != null)
          Row(
            children: [
              const StatusMark(AgentStatus.done),
              Text(l10n.inbox_done, style: KrillType.uiMeta),
            ],
          )
        else if (_item.needsReview && _item.wikiEditId == null)
          const Align(
            alignment: AlignmentDirectional.centerStart,
            child: StatusMark(AgentStatus.blocked),
          )
        else if (!widget.phone && action != null)
          action,
        if (error != null)
          Padding(
            padding: const EdgeInsets.only(top: KrillSpace.rowGap),
            child: Text(rpcText(l10n, error), style: KrillType.uiBody),
          ),
      ],
    );
    if (!widget.phone || action == null) return summary;
    return Column(
      children: [
        Expanded(child: summary),
        const Divider(height: KrillSizes.border),
        Padding(padding: const EdgeInsets.all(KrillSpace.rowX), child: action),
      ],
    );
  }
}
