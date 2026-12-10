import 'package:material_ui/material_ui.dart';

import '../../../l10n/app_localizations.dart';
import '../../../theme/tokens.dart';
import '../../intel/edit_applier.dart';
import '../../intel/intel_bridge.dart' as fx;
import '../../protocol.dart';

Future<Set<int>?> showEditPreview(
  BuildContext context,
  EditPreviewRequest request,
) async {
  if (!context.mounted || request.cancelled) return null;
  final navigator = Navigator.of(context, rootNavigator: true);
  final route = DialogRoute<Set<int>>(
    context: context,
    animationStyle: AnimationStyle.noAnimation,
    builder: (_) => EditPreview(request: request),
  );
  void close() {
    if (navigator.mounted && route.isActive) navigator.removeRoute(route);
  }

  request.cancellation?.addListener(close);
  try {
    return await navigator.push(route);
  } finally {
    request.cancellation?.removeListener(close);
  }
}

String editIssueText(AppLocalizations l10n, String reason) => switch (reason) {
  EditorErrors.fsForbidden || 'forbidden' => l10n.editor_edit_forbidden,
  EditorErrors.notFound => l10n.editor_edit_missing,
  EditorErrors.fsBinary || 'binary' => l10n.editor_edit_binary,
  'changed_since_search' => l10n.editor_edit_search_changed,
  'cannot_replace' => l10n.editor_edit_search_unreplaceable,
  'version' || 'hash' => l10n.editor_edit_file_changed,
  _ => reason,
};

class EditPreview extends StatefulWidget {
  const EditPreview({super.key, required this.request});
  final EditPreviewRequest request;

  @override
  State<EditPreview> createState() => _EditPreviewState();
}

class _EditPreviewState extends State<EditPreview> {
  late final _included = {
    for (var i = 0; i < widget.request.steps.length; i++) i,
  };
  int _selection = 0;
  late Future<String?>? _read = _load(0);

  Future<String?>? _load(int index) {
    final step = widget.request.steps.elementAtOrNull(index);
    if (step is! fx.EditStep_Text ||
        widget.request.before.containsKey(step.path)) {
      return null;
    }
    return widget.request.readBefore?.call(step.path);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final request = widget.request;
    final selected = request.steps.elementAtOrNull(_selection);

    return AlertDialog(
      title: Text(request.label ?? l10n.editor_edit_preview),
      content: SizedBox(
        width: 760,
        height: 440,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Expanded(
              flex: 2,
              child: ListView(
                children: [
                  for (var i = 0; i < request.steps.length; i++)
                    _step(context, i, request.steps[i]),
                  for (final issue in request.blocked)
                    _issue(l10n, issue, warning: false),
                  for (final issue in request.skipped)
                    _issue(l10n, issue, warning: true),
                ],
              ),
            ),
            const VerticalDivider(width: KrillSpace.rowX),
            Expanded(
              flex: 3,
              child: FutureBuilder<String?>(
                future: _read,
                builder: (context, snapshot) {
                  final text = selected is fx.EditStep_Text
                      ? request.before[selected.path] ??
                            (snapshot.connectionState == ConnectionState.done
                                ? snapshot.data
                                : null)
                      : null;
                  final snippet = selected is fx.EditStep_Text && text != null
                      ? previewLines(text, selected.changes)
                      : const <PreviewLine>[];
                  return ListView.builder(
                    itemCount: snippet.length,
                    itemBuilder: (context, index) {
                      final line = snippet[index];
                      return ColoredBox(
                        color: line.added
                            ? KrillEditorColors.diffAdded
                            : line.removed
                            ? KrillEditorColors.diffRemoved
                            : KrillColors.surfacePopover,
                        child: Text(line.text, style: KrillType.editor),
                      );
                    },
                  );
                },
              ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.editor_cancel),
        ),
        FilledButton(
          onPressed: request.blocked.isNotEmpty || _included.isEmpty
              ? null
              : () => Navigator.pop(context, Set.of(_included)),
          child: Text(l10n.editor_edit_apply),
        ),
      ],
    );
  }

  Widget _step(BuildContext context, int index, fx.EditStep step) {
    final l10n = AppLocalizations.of(context);
    final (path, text, icon) = switch (step) {
      fx.EditStep_Text(:final path, :final changes) => (
        path,
        l10n.editor_edit_change_count(changes.length),
        Icons.edit_outlined,
      ),
      fx.EditStep_Create(:final path) => (
        path,
        l10n.editor_edit_new,
        Icons.note_add_outlined,
      ),
      fx.EditStep_Rename(:final from, :final to) => (
        '$from → $to',
        l10n.editor_edit_move,
        Icons.drive_file_rename_outline,
      ),
      fx.EditStep_Delete(:final path) => (
        path,
        l10n.editor_edit_delete,
        Icons.warning_amber,
      ),
    };
    return ListTile(
      dense: true,
      selected: index == _selection,
      leading: step is fx.EditStep_Text
          ? Checkbox(
              value: _included.contains(index),
              onChanged: (enabled) {
                setState(() {
                  if (enabled == true) {
                    _included.add(index);
                  } else {
                    _included.remove(index);
                  }
                });
              },
            )
          : Icon(icon, size: KrillSizes.icon),
      title: Text(path, maxLines: 2, overflow: TextOverflow.ellipsis),
      subtitle: Text(text),
      onTap: () => setState(() {
        _selection = index;
        _read = _load(index);
      }),
    );
  }

  Widget _issue(
    AppLocalizations l10n,
    EditIssue issue, {
    required bool warning,
  }) => ListTile(
    dense: true,
    leading: Icon(
      warning ? Icons.warning_amber : Icons.error_outline,
      color: warning ? KrillColors.feedbackWarning : KrillColors.feedbackError,
    ),
    title: Text(issue.path),
    subtitle: Text(editIssueText(l10n, issue.reason)),
  );
}

class ConflictsDialog extends StatelessWidget {
  const ConflictsDialog({super.key, required this.issues, this.onRecompute});
  final List<EditIssue> issues;
  final VoidCallback? onRecompute;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(l10n.editor_edit_conflict),
      content: SizedBox(
        width: 480,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            spacing: KrillSpace.rowGap,
            children: [
              for (final issue in issues)
                Text('${issue.path} · ${editIssueText(l10n, issue.reason)}'),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.common_close),
        ),
        if (onRecompute case final recompute?)
          FilledButton(
            onPressed: () {
              Navigator.pop(context);
              recompute();
            },
            child: Text(l10n.editor_edit_recompute),
          ),
      ],
    );
  }
}
