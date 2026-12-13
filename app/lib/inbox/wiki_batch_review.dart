import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/action_key.dart';
import '../model/protocol.dart';
import '../model/rpc_text.dart';
import '../src/rust/api/session.dart' show Session;
import '../src/rust/api/wiki/views.dart';
import '../src/rust/api/watch/event.dart';
import '../theme/tokens.dart';
import '../widgets/patch_view.dart';
import 'review_frame.dart';

class WikiBatchReview extends StatefulWidget {
  const WikiBatchReview({
    super.key,
    required this.batch,
    required this.rpc,
    required this.events,
    this.header,
    this.phone = false,
    this.verifyCurator,
  });

  final int batch;
  final SessionRpc rpc;
  final Stream<WatchEvent> events;
  final Widget? header;
  final bool phone;

  /// Checks before each read that this daemon still curates the batch; it
  /// throws to show the error instead of the batch.
  final Future<void> Function()? verifyCurator;

  @override
  State<WikiBatchReview> createState() => _WikiBatchReviewState();
}

class _WikiBatchReviewState extends State<WikiBatchReview> {
  late StreamSubscription<WatchEvent> _events;
  Object _binding = Object();
  Object? _read;
  Object? _readError;
  Object? _actionError;
  bool _sending = false;
  String? _status;
  String? _settledStatus;
  List<WikiChangeView> _changes = [];
  List<WikiDismissedView> _dismiss = [];
  final Set<String> _excluded = {};
  ({int applied, int excluded, int conflict})? _result;

  String? get _effectiveStatus => _settledStatus ?? _status;
  bool get _pending => _effectiveStatus == 'pending';
  bool get _canAct =>
      _pending && !_sending && _read == null && _readError == null;

  @override
  void initState() {
    super.initState();
    _listen();
    unawaited(_reload());
  }

  @override
  void didUpdateWidget(covariant WikiBatchReview oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.events != widget.events) {
      unawaited(_events.cancel());
      _listen();
    }
    if (oldWidget.batch != widget.batch ||
        oldWidget.rpc != widget.rpc ||
        oldWidget.events != widget.events) {
      _binding = Object();
      _status = null;
      _settledStatus = null;
      _sending = false;
      _actionError = null;
      _changes = [];
      _dismiss = [];
      _excluded.clear();
      _result = null;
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
      final changed = switch (event) {
        WatchEvent_WikiSynced() => true,
        WatchEvent_Wiki(:final batch) => batch == widget.batch,
        _ => false,
      };
      if (changed) unawaited(_reload());
    });
  }

  Future<void> _reload() async {
    final read = Object();
    setState(() {
      _read = read;
      _readError = null;
    });
    try {
      if (widget.verifyCurator case final verify?) await verify();
      final data = await widget.rpc(
        (session) => session.wikiBatchShow(id: widget.batch),
      );
      if (!mounted || _read != read) return;
      final status = data.status;
      final changes = data.changes;
      setState(() {
        _read = null;
        _status = status;
        _changes = changes;
        _dismiss = data.dismiss;
        _excluded.retainAll(changes.map((change) => change.path));
        if (status != 'pending') _actionError = null;
      });
    } catch (error) {
      if (!mounted || _read != read) return;
      setState(() {
        _read = null;
        _readError = error;
      });
    }
  }

  Future<void> _confirmRejection() async {
    if (!_canAct) return;
    final binding = _binding;
    final l10n = AppLocalizations.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        content: Text(l10n.wiki_batch_reject_confirm),
        actions: [
          TextButton(
            style: _actionStyle,
            onPressed: () => Navigator.pop(context, false),
            child: Text(l10n.editor_cancel),
          ),
          FilledButton(
            style: _actionStyle,
            onPressed: () => Navigator.pop(context, true),
            child: Text(l10n.wiki_batch_reject),
          ),
        ],
      ),
    );
    if (!mounted || _binding != binding || confirmed != true) return;
    await _send(reject: true);
  }

  Future<void> _send({required bool reject}) async {
    if (!_canAct || (!reject && _changes.length == _excluded.length)) return;
    final binding = _binding;
    setState(() {
      _sending = true;
      _actionError = null;
    });
    try {
      final exclude = [
        for (final change in _changes)
          if (_excluded.contains(change.path)) change.path,
      ];
      final WikiBatchResultView? data;
      if (reject) {
        await callOnce<void>(
          widget.rpc,
          (Session session, key) => session.wikiBatchReject(
            requestId: key.requestId,
            id: widget.batch,
          ),
        );
        data = null;
      } else {
        data = await callOnce<WikiBatchResultView>(
          widget.rpc,
          (Session session, key) => session.wikiBatchApply(
            requestId: key.requestId,
            id: widget.batch,
            exclude: exclude,
          ),
        );
      }
      if (!mounted || _binding != binding) return;
      setState(() {
        _sending = false;
        _settledStatus = data?.status ?? 'rejected';
        if (data != null) {
          _result = (
            applied: data.applied,
            excluded: data.excluded,
            conflict: data.conflict,
          );
        }
      });
      await _reload();
    } catch (error) {
      if (!mounted || _binding != binding) return;
      setState(() {
        _sending = false;
        _actionError = error;
      });
      if (rpcCode(error) == 'wiki_batch_closed') await _reload();
    }
  }

  static const _actionStyle = ButtonStyle(
    minimumSize: WidgetStatePropertyAll(Size.square(KrillSizes.touchMin)),
    visualDensity: VisualDensity.standard,
  );

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final included = _changes.length - _excluded.length;
    final status = _effectiveStatus;
    final header =
        widget.header ??
        Text(l10n.wiki_batch_heading(widget.batch), style: KrillType.uiTitle);
    final banner = _banner(l10n);
    final items = <Widget>[
      if (status == null && _read != null) Text(l10n.wiki_batch_loading),
      for (final change in _changes) _change(l10n, change),
      if (_dismiss.isNotEmpty)
        ExpansionTile(
          key: PageStorageKey((_binding, 'dismiss')),
          title: Text(l10n.wiki_batch_dismiss(_dismiss.length)),
          children: [
            for (final material in _dismiss)
              ListTile(title: Text(material.firstLine)),
          ],
        ),
    ];

    if (!_pending) {
      return ListView(
        padding: const EdgeInsets.all(KrillSpace.mobileEdge),
        children: [header, ?banner, ...items],
      );
    }
    return ReviewFrame(
      header: header,
      banner: banner,
      items: items,
      secondary: TextButton(
        style: _actionStyle,
        onPressed: _canAct ? _confirmRejection : null,
        child: Text(l10n.wiki_batch_reject),
      ),
      primary: FilledButton(
        style: _actionStyle,
        onPressed: _canAct && included > 0 ? () => _send(reject: false) : null,
        child: Text(l10n.wiki_batch_apply(included)),
      ),
    );
  }

  Widget? _banner(AppLocalizations l10n) {
    final result = _result;
    final status = switch (_effectiveStatus) {
      'applied' => l10n.wiki_batch_applied,
      'partial' => l10n.wiki_batch_partial,
      'rejected' => l10n.wiki_batch_rejected,
      _ => null,
    };
    final error = _readError ?? _actionError;
    final messages = [
      if (result != null)
        l10n.wiki_batch_result(result.applied, result.excluded, result.conflict)
      else
        ?status,
      if (result != null
          ? result.conflict > 0
          : _changes.any((change) => change.decision == 'conflict'))
        l10n.wiki_batch_conflict_note,
      if (_pending &&
          _excluded.isNotEmpty &&
          _excluded.length == _changes.length)
        l10n.wiki_batch_all_excluded,
      if (error != null)
        rpcCode(error) == 'wiki_review_curator_changed'
            ? l10n.wiki_review_curator_changed
            : rpcText(l10n, error),
    ];
    if (messages.isEmpty) return null;
    return Semantics(
      liveRegion: true,
      child: Container(
        margin: const EdgeInsets.symmetric(vertical: KrillSpace.paneGap),
        padding: const EdgeInsets.all(KrillSpace.rowX),
        decoration: const BoxDecoration(
          color: KrillColors.overlaySelected,
          borderRadius: BorderRadius.all(Radius.circular(KrillRadius.row)),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          spacing: KrillSpace.rowGap,
          children: [
            for (final message in messages)
              Text(message, style: KrillType.uiBody),
            if (_readError != null)
              TextButton(
                style: _actionStyle,
                onPressed: _reload,
                child: Text(l10n.common_retry),
              ),
          ],
        ),
      ),
    );
  }

  Widget _change(AppLocalizations l10n, WikiChangeView change) {
    final path = change.path;
    final op = switch (change.op) {
      'create' => l10n.wiki_batch_create,
      'update' => l10n.wiki_batch_update,
      'delete' => l10n.wiki_batch_delete,
      final value => value,
    };
    final decision = switch (change.decision) {
      'applied' => l10n.wiki_batch_change_applied,
      'excluded' => l10n.wiki_batch_change_excluded,
      'conflict' => l10n.wiki_batch_change_conflict,
      'forwarded' => l10n.wiki_batch_change_forwarded,
      _ => null,
    };
    final reason = change.reason;
    return Column(
      key: ValueKey(path),
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        const Divider(height: KrillSizes.border),
        if (_pending)
          CheckboxListTile(
            contentPadding: const EdgeInsets.symmetric(
              horizontal: KrillSpace.rowX,
            ),
            materialTapTargetSize: MaterialTapTargetSize.padded,
            controlAffinity: ListTileControlAffinity.leading,
            title: Text(path, style: KrillType.uiBody),
            subtitle: Text(op, style: KrillType.uiMeta),
            value: !_excluded.contains(path),
            onChanged: _canAct
                ? (checked) => setState(() {
                    if (checked == true) {
                      _excluded.remove(path);
                    } else {
                      _excluded.add(path);
                    }
                  })
                : null,
          )
        else
          ListTile(
            contentPadding: const EdgeInsets.symmetric(
              horizontal: KrillSpace.rowX,
            ),
            title: Text(path, style: KrillType.uiBody),
            subtitle: Text(op, style: KrillType.uiMeta),
            trailing: decision == null
                ? null
                : Text(decision, style: KrillType.uiMeta),
          ),
        if (reason.isNotEmpty)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
            child: Text(reason, style: KrillType.uiBody),
          ),
        ExpansionTile(
          key: PageStorageKey((_binding, 'diff', path)),
          initiallyExpanded: _changes.length <= 3,
          tilePadding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
          title: Text(l10n.wiki_batch_diff, style: KrillType.uiMeta),
          children: [
            SizedBox(
              height: KrillSizes.mobileRow * 2,
              child: PatchView(patch: change.diff, wrap: widget.phone),
            ),
          ],
        ),
      ],
    );
  }
}
