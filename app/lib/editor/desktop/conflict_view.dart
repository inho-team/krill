import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../theme/tokens.dart';
import '../document.dart';
import 'diff_view.dart';

class ConflictView extends StatefulWidget {
  const ConflictView({
    super.key,
    required this.doc,
    required SaveConflict conflict,
  }) : conflict = conflict,
       remoteText = null;
  const ConflictView.recovery({
    super.key,
    required this.doc,
    required String remoteText,
  }) : remoteText = remoteText,
       conflict = null;
  final EditorDocument doc;
  final SaveConflict? conflict;
  final String? remoteText;

  @override
  State<ConflictView> createState() => _ConflictViewState();
}

class _ConflictViewState extends State<ConflictView> {
  late SaveConflict? _conflict = widget.conflict;
  late final EditorDocument _draft = EditorDocument(
    path: widget.doc.path,
    rpc: widget.doc.rpc,
    autoLease: false,
  )..initializeSnapshot(widget.doc.controller.text, editable: true);
  bool _busy = false;
  bool _failed = false;

  @override
  void dispose() {
    _draft.dispose();
    super.dispose();
  }

  Future<void> _useDisk() async {
    if (widget.remoteText case final remote?) {
      _resolveRemote(remote);
      return;
    }
    setState(() => _busy = true);
    try {
      await widget.doc.revert();
      if (mounted) Navigator.pop(context, true);
    } catch (_) {
      if (mounted) {
        setState(() {
          _busy = false;
          _failed = true;
        });
      }
    }
  }

  Future<void> _useMine() async {
    if (widget.remoteText case final remote?) {
      _resolveRemote(remote, localText: _draft.controller.text);
      return;
    }
    setState(() => _busy = true);
    final result = await widget.doc.saveOverwrite(
      _conflict!,
      text: _draft.controller.text,
    );
    if (!mounted) return;
    if (result is Saved) {
      Navigator.pop(context, true);
    } else {
      setState(() {
        _busy = false;
        _failed = result is SaveFailed;
        if (result is SaveConflict) _conflict = result;
      });
    }
  }

  void _resolveRemote(String remote, {String? localText}) {
    if (widget.doc.resolveRecovery(remote, localText: localText)) {
      Navigator.pop(context, true);
    } else {
      setState(() => _failed = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Dialog(
      backgroundColor: KrillColors.surfacePopover,
      child: SizedBox(
        width: KrillSizes.panelMax,
        height: KrillSizes.palette,
        child: Column(
          children: [
            Wrap(
              spacing: KrillSpace.rowGap,
              children: [
                TextButton(
                  onPressed: _busy ? null : _useDisk,
                  child: Text(
                    widget.remoteText == null
                        ? l10n.editor_use_disk
                        : l10n.editor_use_remote,
                  ),
                ),
                TextButton(
                  onPressed: _busy || !widget.doc.leasedByMe ? null : _useMine,
                  child: Text(l10n.editor_keep_mine),
                ),
                TextButton(
                  onPressed: _busy ? null : () => Navigator.pop(context, false),
                  child: Text(l10n.editor_cancel),
                ),
              ],
            ),
            if (_failed)
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  const Icon(
                    Icons.error_outline,
                    color: KrillColors.feedbackError,
                  ),
                  Text(l10n.d1_operation_failed),
                ],
              ),
            Expanded(
              child: DiffView(
                right: _draft,
                base: widget.remoteText ?? _conflict!.diskText,
                mode: DiffMode.sideBySide,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
