import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../theme/tokens.dart';
import '../git_gutter.dart';
import '../line_diff.dart';

class HunkPopup extends StatefulWidget {
  const HunkPopup({
    super.key,
    required this.git,
    required this.hunk,
    required this.line,
    required this.root,
  });

  final GitGutter git;
  final DiffHunk hunk;
  final int line;
  final String root;

  @override
  State<HunkPopup> createState() => _HunkPopupState();
}

class _HunkPopupState extends State<HunkPopup> {
  late final Future<String?> _patch = widget.git.patchAt(
    widget.root,
    widget.line,
  );
  bool _busy = false;
  bool _error = false;

  Future<void> _stage(String patch) async {
    setState(() => _busy = true);
    try {
      await widget.git.stage(patch);
      if (mounted) Navigator.pop(context, true);
    } catch (_) {
      if (mounted) {
        setState(() {
          _error = true;
          _busy = false;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final doc = widget.git.doc;
    final hunk = widget.hunk;
    final newLines = editorLines(doc.controller.text);
    return AlertDialog(
      backgroundColor: KrillColors.surfacePopover,
      content: SizedBox(
        width: KrillSizes.palette,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _preview(widget.git.baseLines(hunk), KrillEditorColors.diffRemoved),
            _preview(
              newLines.skip(hunk.bStart).take(hunk.bLen),
              KrillEditorColors.diffAdded,
            ),
          ],
        ),
      ),
      actions: [
        if (_error)
          Text(
            l10n.d1_operation_failed,
            style: const TextStyle(color: KrillColors.feedbackError),
          ),
        TextButton(
          onPressed: _busy || doc.readOnly
              ? null
              : () {
                  if (widget.git.revert(hunk)) Navigator.pop(context, false);
                },
          child: Text(l10n.hunk_revert),
        ),
        if (doc.dirty)
          Text(l10n.hunk_stage_needs_save)
        else
          FutureBuilder(
            future: _patch,
            builder: (context, snapshot) {
              final patch = snapshot.data;
              return TextButton(
                onPressed: _busy || patch == null ? null : () => _stage(patch),
                child: Text(l10n.hunk_stage),
              );
            },
          ),
      ],
    );
  }

  Widget _preview(Iterable<String> lines, Color color) => Expanded(
    child: ColoredBox(
      color: color,
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxHeight: KrillSizes.panelMin),
        child: SingleChildScrollView(
          child: SelectableText(lines.join('\n'), style: KrillType.editor),
        ),
      ),
    ),
  );
}
