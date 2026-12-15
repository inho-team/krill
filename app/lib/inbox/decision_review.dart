import 'dart:async';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/action_key.dart';
import '../model/protocol.dart';
import '../model/rpc_text.dart';
import '../src/rust/api/inbox.dart';
import '../src/rust/api/inbox/views.dart';
import '../src/rust/api/session.dart' show Session;
import '../src/rust/api/watch/event.dart';
import '../theme/tokens.dart';
import 'review_frame.dart';

class DecisionReview extends StatefulWidget {
  const DecisionReview({
    super.key,
    required this.decision,
    required this.rpc,
    required this.events,
    this.header,
  });

  final int decision;
  final SessionRpc rpc;
  final Stream<WatchEvent> events;
  final Widget? header;

  @override
  State<DecisionReview> createState() => _DecisionReviewState();
}

class _DecisionReviewState extends State<DecisionReview> {
  static const _custom = Object();
  static const _actionStyle = ButtonStyle(
    minimumSize: WidgetStatePropertyAll(Size.square(KrillSizes.touchMin)),
    visualDensity: VisualDensity.standard,
  );

  late StreamSubscription<WatchEvent> _events;
  Object? _read;
  Object? _send;
  Object? _readError;
  Object? _sendError;
  bool _refreshAfterSend = false;
  DecisionView? _decision;
  final _selections = <int, Object>{};
  final _texts = <int, String>{};

  List<DecisionItemView> get _items => _decision?.items ?? const [];
  Set<int> get _answered => {
    for (final answer in _decision?.answers ?? const <DecisionAnswerView>[])
      answer.item,
  };
  bool get _open => _decision?.status == 'open';
  bool get _editable =>
      _open && _read == null && _send == null && _readError == null;

  Iterable<int> get _unanswered =>
      Iterable<int>.generate(_items.length)
          .map((index) => index + 1)
          .where((number) => !_answered.contains(number));

  String? _recommendation(int number) => _items[number - 1].recommended;

  @override
  void initState() {
    super.initState();
    _listen();
    unawaited(_reload());
  }

  @override
  void didUpdateWidget(covariant DecisionReview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.events != widget.events) {
      unawaited(_events.cancel());
      _listen();
    }
    if (oldWidget.decision != widget.decision ||
        oldWidget.rpc != widget.rpc ||
        oldWidget.events != widget.events) {
      _decision = null;
      _send = null;
      _sendError = null;
      _refreshAfterSend = false;
      _selections.clear();
      _texts.clear();
      unawaited(_reload());
    }
  }

  @override
  void dispose() {
    unawaited(_events.cancel());
    super.dispose();
  }

  void _listen() {
    _events = widget.events.listen((event) {
      if (event is! WatchEvent_Inbox) return;
      final inboxId = _decision?.inboxId;
      if (inboxId != null && event.id != inboxId) return;
      if (_send != null) {
        _refreshAfterSend = true;
      } else {
        unawaited(_reload());
      }
    });
  }

  void _accept(DecisionView reply) {
    _decision = reply;
    final editable = _open ? _unanswered.toSet() : const <int>{};
    _selections.removeWhere((number, _) => !editable.contains(number));
    _texts.removeWhere((number, _) => !editable.contains(number));
    if (!_open) _sendError = null;
  }

  Future<void> _reload() async {
    final read = Object();
    setState(() {
      _read = read;
      _readError = null;
    });
    try {
      final reply = await widget.rpc(
        (session) => session.decisionShow(id: widget.decision),
      );
      if (!mounted || _read != read) return;
      setState(() {
        _accept(reply);
        _read = null;
      });
    } catch (error) {
      if (!mounted || _read != read) return;
      setState(() {
        _read = null;
        _readError = error;
      });
    }
  }

  List<DecisionPickView> _draftPicks() => [
    for (final item in _unanswered)
      if (_selections[item] case final String key)
        DecisionPickView.choice(item: item, key: key)
      else if (_texts[item] case final String text when text.trim().isNotEmpty)
        DecisionPickView.text(item: item, text: text.trim()),
  ];

  Future<void> _answer({bool recommended = false}) async {
    if (!_editable) return;
    final unanswered = _unanswered.toList();
    if (recommended &&
        unanswered.any((item) => _recommendation(item) == null)) {
      return;
    }
    final version = _decision?.version;
    if (version == null) {
      setState(
        () =>
            _sendError = const RpcFailure(-32003, 'decision_version_required'),
      );
      return;
    }
    final picks = recommended ? const <DecisionPickView>[] : _draftPicks();
    if (recommended ? unanswered.isEmpty : picks.isEmpty) return;
    final send = Object();
    setState(() {
      _send = send;
      _sendError = null;
    });
    try {
      final reply = await callOnce<DecisionView>(
        widget.rpc,
        (Session session, key) => session.decisionAnswer(
          id: widget.decision,
          requestId: key.requestId,
          expectedVersion: version,
          answer: recommended
              ? DecisionAnswerInput.recommendedItems(
                  items: Uint32List.fromList(unanswered),
                )
              : DecisionAnswerInput.picks(picks: picks),
        ),
      );
      if (!mounted || _send != send) return;
      setState(() => _accept(reply));
    } catch (error) {
      if (!mounted || _send != send) return;
      if (const {
        'decision_closed',
        'decision_conflict',
      }.contains(rpcCode(error))) {
        _refreshAfterSend = true;
      } else {
        setState(() => _sendError = error);
      }
    } finally {
      if (mounted && _send == send) {
        setState(() => _send = null);
        if (_refreshAfterSend) {
          _refreshAfterSend = false;
          await _reload();
        }
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final error = _readError ?? _sendError;
    final header =
        widget.header ?? Text(_decision?.title ?? '', style: KrillType.uiTitle);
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
    final status = switch (_decision?.status) {
      'answered' => l10n.review_decision_answered,
      'cancelled' => l10n.review_decision_cancelled,
      null when _read != null => l10n.review_decision_loading,
      _ => null,
    };
    final items = [
      if (status != null)
        Semantics(
          liveRegion: true,
          child: Text(status, style: KrillType.uiBody),
        ),
      for (final (index, item) in _items.indexed) _item(l10n, index + 1, item),
    ];
    if (!_open) {
      return ListView(
        padding: const EdgeInsets.all(KrillSpace.mobileEdge),
        children: [
          if (widget.header != null || _decision != null) header,
          ?banner,
          ...items,
        ],
      );
    }
    final missing = _unanswered.where((item) => _recommendation(item) == null);
    final picks = _draftPicks();
    final remaining = _unanswered.length;
    return ReviewFrame(
      header: header,
      banner: banner,
      items: items,
      actionNote: Semantics(
        liveRegion: true,
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            if (_answered.isNotEmpty)
              Text(
                l10n.review_decision_remaining(remaining),
                style: KrillType.uiMeta,
              )
            else if (picks.isNotEmpty && picks.length < remaining)
              Text(
                l10n.review_decision_pending(remaining - picks.length),
                style: KrillType.uiMeta,
              ),
            if (missing.isNotEmpty)
              Text(
                l10n.review_decision_missing_recommended(missing.join(', ')),
                style: KrillType.uiMeta,
              ),
          ],
        ),
      ),
      secondary: TextButton(
        style: _actionStyle,
        onPressed: _editable && missing.isEmpty && remaining > 0
            ? () => _answer(recommended: true)
            : null,
        child: Text(l10n.review_decision_use_recommended),
      ),
      primary: FilledButton(
        style: _actionStyle,
        onPressed: _editable && picks.isNotEmpty ? _answer : null,
        child: Text(l10n.review_decision_send),
      ),
    );
  }

  Widget _item(AppLocalizations l10n, int number, DecisionItemView item) {
    final options = item.options;
    final saved = _decision?.answers
        .where((answer) => answer.item == number)
        .firstOrNull;
    final answer = switch (saved) {
      DecisionAnswerView(text: final text?) => text,
      DecisionAnswerView(choice: final key?) =>
        options.where((option) => option.key == key).firstOrNull?.label ?? key,
      _ => null,
    };
    final selection = _selections[number];
    return Padding(
      key: ValueKey(number),
      padding: const EdgeInsets.symmetric(vertical: KrillSpace.rowGap),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        spacing: KrillSpace.rowGap,
        children: [
          const Divider(height: KrillSizes.border),
          Text('$number. ${item.question}', style: KrillType.uiLabel),
          if (item.context case final context? when context.isNotEmpty)
            ExpansionTile(
              tilePadding: EdgeInsets.zero,
              title: Text(
                l10n.review_decision_context,
                style: KrillType.uiMeta,
              ),
              expandedAlignment: Alignment.centerLeft,
              children: [Text(context, style: KrillType.uiBody)],
            ),
          if (answer != null)
            Text(l10n.review_decision_saved(answer), style: KrillType.uiBody)
          else if (_open) ...[
            if (options.isNotEmpty)
              RadioGroup<Object>(
                groupValue: selection,
                onChanged: (value) => setState(() {
                  if (value != null) _selections[number] = value;
                }),
                child: Column(
                  children: [
                    for (final option in options)
                      _option(l10n, option, item.recommended == option.key),
                    RadioListTile<Object>(
                      value: _custom,
                      enabled: _editable,
                      contentPadding: EdgeInsets.zero,
                      visualDensity: VisualDensity.standard,
                      title: Text(
                        l10n.review_decision_custom,
                        style: KrillType.uiBody,
                      ),
                    ),
                  ],
                ),
              ),
            if (options.isEmpty || selection == _custom)
              TextFormField(
                initialValue: _texts[number],
                enabled: _editable,
                minLines: 2,
                maxLines: 5,
                decoration: InputDecoration(
                  labelText: l10n.review_decision_custom,
                ),
                onChanged: (text) => setState(() => _texts[number] = text),
              ),
          ],
        ],
      ),
    );
  }

  Widget _option(
    AppLocalizations l10n,
    DecisionOptionView option,
    bool recommended,
  ) {
    final tradeoff = option.tradeoff;
    return RadioListTile<Object>(
      value: option.key,
      enabled: _editable,
      contentPadding: EdgeInsets.zero,
      visualDensity: VisualDensity.standard,
      title: Text(option.label, style: KrillType.uiBody),
      subtitle: tradeoff == null && !recommended
          ? null
          : Text(
              [
                if (recommended) l10n.review_decision_recommended,
                ?tradeoff,
              ].join(' · '),
              style: KrillType.uiMeta.copyWith(color: KrillColors.textMuted),
            ),
    );
  }
}
