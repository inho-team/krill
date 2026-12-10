import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../mobile/first_connection.dart';
import '../../mobile/fleet.dart';
import '../../mobile/paste_send.dart';
import '../../model/protocol.dart';
import '../../theme/tokens.dart';
import '../comments.dart';
import 'line_comment.dart';

class LineCommentSheet extends StatefulWidget {
  const LineCommentSheet({
    super.key,
    required this.relPath,
    required this.anchor,
    required this.targets,
    required this.defaultTarget,
    required this.call,
    this.range,
    this.fleet,
  });

  final String relPath;
  final CommentAnchor anchor;
  final List<SessionRef> targets;
  final SessionRef defaultTarget;
  final JsonRpc call;
  final CommentRange? range;
  final Fleet? fleet;

  @override
  State<LineCommentSheet> createState() => _LineCommentSheetState();
}

class _LineCommentSheetState extends State<LineCommentSheet> {
  final _text = TextEditingController();
  SessionKey? _target;
  late int _start, _end;
  bool _busy = false, _error = false, _pasted = false;

  List<SessionRef> get _targets => widget.fleet == null
      ? widget.targets
      : commentTargets(widget.fleet!, widget.defaultTarget);

  @override
  void initState() {
    super.initState();
    final (start, end) = switch (widget.anchor) {
      WorkTreeLines(:final start, :final end) => (start, end),
      RemovedLines(:final oldStart, :final oldEnd) => (oldStart, oldEnd),
    };
    _start = start;
    _end = end;
    _target =
        _targets
            .where((target) => target.key == widget.defaultTarget.key)
            .firstOrNull
            ?.key ??
        _targets.firstOrNull?.key;
    widget.fleet?.addListener(_changed);
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  @override
  void dispose() {
    widget.fleet?.removeListener(_changed);
    _text.dispose();
    super.dispose();
  }

  Future<void> _send(SessionRef target) async {
    final copy = AppLocalizations.of(context);
    setState(() {
      _busy = true;
      _error = false;
    });
    try {
      if (target.term.status == AgentStatus.blocked) {
        final proceed = await showDialog<bool>(
          context: context,
          builder: (context) => AlertDialog(
            content: Text(copy.editor_m_comment_blocked),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(context, false),
                child: Text(copy.editor_m_comment_cancel),
              ),
              FilledButton(
                onPressed: () => Navigator.pop(context, true),
                child: Text(copy.editor_m_comment_send_confirm),
              ),
            ],
          ),
        );
        if (proceed != true || !mounted) return;
      }
      final current = _targets
          .where((item) => item.key == target.key)
          .firstOrNull;
      if (current?.term.state != TermState.running) {
        if (mounted) setState(() => _error = true);
        return;
      }
      if (_pasted) {
        await sendPasteEnter(widget.call, target.term.id);
      } else {
        final anchor = widget.range?.anchor(_start, _end) ?? widget.anchor;
        final comment = commentFor(widget.relPath, anchor, _text.text);
        await sendPasteThenEnterRpc(
          widget.call,
          target.term.id,
          formatLineComment(comment),
        );
      }
      if (mounted) Navigator.pop(context, true);
    } on PasteEnterFailure {
      if (mounted) {
        setState(() {
          _pasted = true;
          _error = true;
        });
      }
    } catch (_) {
      if (mounted) setState(() => _error = true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final targets = _targets;
    final selected = targets
        .where((target) => target.key == _target)
        .firstOrNull;
    final choice = selected?.key;
    final range = widget.range;
    return SafeArea(
      child: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(
          KrillSpace.mobileEdge,
          12,
          KrillSpace.mobileEdge,
          KrillSpace.mobileEdge + MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          mainAxisSize: MainAxisSize.min,
          children: [
            MobileTitle(copy.editor_m_comment_title),
            if (range != null) ...[
              Text(
                [
                  for (
                    var line = _start;
                    line <= _end && line < _start + 3;
                    line++
                  )
                    range.textAt(line),
                ].join('\n'),
                style: KrillType.mobileTerminal,
                maxLines: 3,
                overflow: TextOverflow.ellipsis,
              ),
              Wrap(
                children: [
                  TextButton(
                    onPressed:
                        _busy ||
                            _pasted ||
                            !range.canExtend(_start, _end, above: true)
                        ? null
                        : () => setState(() => _start--),
                    child: Text(copy.editor_m_comment_above),
                  ),
                  TextButton(
                    onPressed:
                        _busy ||
                            _pasted ||
                            !range.canExtend(_start, _end, above: false)
                        ? null
                        : () => setState(() => _end++),
                    child: Text(copy.editor_m_comment_below),
                  ),
                ],
              ),
            ],
            DropdownButton<SessionKey>(
              isExpanded: true,
              value: choice,
              hint: Text(copy.editor_m_comment_target),
              items: targets
                  .map(
                    (item) => DropdownMenuItem(
                      value: item.key,
                      child: Text(item.title),
                    ),
                  )
                  .toList(),
              onChanged: _busy || _pasted || targets.isEmpty
                  ? null
                  : (value) => setState(() => _target = value),
            ),
            TextField(
              controller: _text,
              minLines: 2,
              maxLines: 5,
              readOnly: _busy || _pasted,
              decoration: InputDecoration(hintText: copy.editor_m_comment_hint),
            ),
            if (_error)
              Semantics(
                liveRegion: true,
                child: Text(
                  copy.editor_m_comment_failed,
                  style: KrillType.mobileMeta.copyWith(
                    color: KrillColors.feedbackError,
                  ),
                ),
              ),
            const SizedBox(height: 12),
            ValueListenableBuilder(
              valueListenable: _text,
              builder: (_, value, _) => FilledButton(
                onPressed:
                    !_busy &&
                        value.text.trim().isNotEmpty &&
                        selected?.term.state == TermState.running
                    ? () => _send(selected!)
                    : null,
                child: Text(copy.editor_m_comment_send),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

Future<void> openLineComment(
  BuildContext context, {
  required Fleet fleet,
  required SessionRef origin,
  required String relative,
  required CommentRange range,
}) async {
  final targets = commentTargets(fleet, origin);
  final sent = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (_) => LineCommentSheet(
      relPath: relative,
      anchor: range.anchor(range.selected, range.selected),
      range: range,
      targets: targets,
      defaultTarget: origin,
      fleet: fleet,
      call: (method, params) {
        final machine = fleet.machines[origin.machineId];
        if (machine == null) throw const RpcFailure(-32004, 'unavailable');
        return machine.call(method, params);
      },
    ),
  );
  if (sent == true && context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(AppLocalizations.of(context).editor_m_comment_sent),
      ),
    );
  }
}
