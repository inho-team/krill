import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/action_key.dart';
import '../model/event_filter.dart';
import '../model/protocol.dart';
import '../model/rpc_text.dart';
import '../theme/tokens.dart';
import '../widgets/patch_view.dart';
import 'review_frame.dart';

class WikiBatchReview extends StatefulWidget {
  const WikiBatchReview({
    super.key,
    required this.batch,
    required this.call,
    required this.raw,
    this.header,
    this.phone = false,
    this.verifyCurator = false,
  });

  final int batch;
  final JsonRpc call;
  final Stream<JsonObject> raw;
  final Widget? header;
  final bool phone;
  final bool verifyCurator;

  @override
  State<WikiBatchReview> createState() => _WikiBatchReviewState();
}

class _WikiBatchReviewState extends State<WikiBatchReview> {
  late StreamSubscription<JsonObject> _events;
  Object _binding = Object();
  Object? _read;
  Object? _readError;
  Object? _actionError;
  bool _sending = false;
  String? _status;
  String? _settledStatus;
  List<JsonObject> _changes = [];
  List<JsonObject> _dismiss = [];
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
    if (oldWidget.raw != widget.raw) {
      unawaited(_events.cancel());
      _listen();
    }
    if (oldWidget.batch != widget.batch ||
        oldWidget.call != widget.call ||
        oldWidget.raw != widget.raw) {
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
    _events = eventsOf(widget.raw, const {'wiki', 'wiki.synced'}).listen((
      event,
    ) {
      if (event['type'] == 'wiki.synced' || event['batch'] == widget.batch) {
        unawaited(_reload());
      }
    });
  }

  Future<void> _reload() async {
    final read = Object();
    setState(() {
      _read = read;
      _readError = null;
    });
    try {
      final call = widget.call;
      final id = widget.batch;
      if (widget.verifyCurator) {
        final curator = await call('wiki.curator_show', {});
        final hosts = await call('hosts.list', {});
        if (curator['host_id'] != hosts['self_id']) {
          throw const RpcFailure(-32000, 'wiki_review_curator_changed');
        }
      }
      final data = await call('wiki.batch_show', {'id': id});
      if (!mounted || _read != read) return;
      final status = data['status'] as String;
      final changes = List<JsonObject>.from(data['changes'] as List);
      final dismiss = List<JsonObject>.from(data['dismiss'] as List? ?? []);
      setState(() {
        _read = null;
        _status = status;
        _changes = changes;
        _dismiss = dismiss;
        _excluded.retainAll(changes.map((change) => change['path'] as String));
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
      final data = await callOnce(
        widget.call,
        reject ? 'wiki.batch_reject' : 'wiki.batch_apply',
        (key) => {
          'id': widget.batch,
          'key': key.wireKey(),
          if (!reject)
            'exclude': [
              for (final change in _changes)
                if (_excluded.contains(change['path'])) change['path'],
            ],
        },
      );
      if (!mounted || _binding != binding) return;
      setState(() {
        _sending = false;
        _settledStatus = reject ? 'rejected' : data['status'] as String;
        if (!reject) {
          _result = (
            applied: data['applied'] as int,
            excluded: data['excluded'] as int,
            conflict: data['conflict'] as int,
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
              ListTile(title: Text(material['first_line'] as String)),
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
          : _changes.any((change) => change['decision'] == 'conflict'))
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

  Widget _change(AppLocalizations l10n, JsonObject change) {
    final path = change['path'] as String;
    final op = switch (change['op']) {
      'create' => l10n.wiki_batch_create,
      'update' => l10n.wiki_batch_update,
      'delete' => l10n.wiki_batch_delete,
      final String value => value,
      _ => '',
    };
    final decision = switch (change['decision']) {
      'applied' => l10n.wiki_batch_change_applied,
      'excluded' => l10n.wiki_batch_change_excluded,
      'conflict' => l10n.wiki_batch_change_conflict,
      'forwarded' => l10n.wiki_batch_change_forwarded,
      _ => null,
    };
    final reason = change['reason'] as String;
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
              child: PatchView(
                patch: change['diff'] as String,
                wrap: widget.phone,
              ),
            ),
          ],
        ),
      ],
    );
  }
}
