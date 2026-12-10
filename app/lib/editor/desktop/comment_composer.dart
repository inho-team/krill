import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../desktop/pane_frame.dart' show terminalTitle;
import '../../model/protocol.dart';
import '../../theme/tokens.dart';
import '../comments.dart';

Future<String?> composeLineComment(BuildContext context) => showDialog<String>(
  context: context,
  builder: (context) => const _CommentInput(),
);

class _CommentInput extends StatefulWidget {
  const _CommentInput();

  @override
  State<_CommentInput> createState() => _CommentInputState();
}

class _CommentInputState extends State<_CommentInput> {
  final _input = TextEditingController();

  void _submit() {
    if (_input.text.trim().isNotEmpty) Navigator.pop(context, _input.text);
  }

  @override
  void dispose() {
    _input.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return AlertDialog(
      backgroundColor: KrillColors.surfacePopover,
      title: Text(l10n.comment_add),
      content: CallbackShortcuts(
        bindings: {const SingleActivator(LogicalKeyboardKey.enter): _submit},
        child: TextField(
          controller: _input,
          autofocus: true,
          maxLines: 4,
          decoration: InputDecoration(labelText: l10n.comment_add),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.editor_cancel),
        ),
        TextButton(onPressed: _submit, child: Text(l10n.comment_add)),
      ],
    );
  }
}

Future<int?> chooseCommentTarget(
  BuildContext context,
  List<TermInfo> targets,
  int? previous,
) {
  if (targets.length == 1) return Future.value(targets.single.id);
  final ordered = [
    ...targets.where((term) => term.id == previous),
    ...targets.where((term) => term.id != previous),
  ];
  return showDialog<int>(
    context: context,
    builder: (context) {
      final l10n = AppLocalizations.of(context);
      return SimpleDialog(
        title: Text(l10n.comment_target),
        children: [
          for (final term in ordered)
            SimpleDialogOption(
              onPressed: () => Navigator.pop(context, term.id),
              child: Text(terminalTitle(l10n, term)),
            ),
        ],
      );
    },
  );
}

String? commentSendMessage(AppLocalizations l10n, CommentSendResult result) =>
    switch (result) {
      CommentSendResult.sent => null,
      CommentSendResult.promptPending => l10n.comment_prompt_pending,
      CommentSendResult.tooLong => l10n.comment_too_long,
      CommentSendResult.targetGone => l10n.comment_target_gone,
      CommentSendResult.failed => l10n.d1_operation_failed,
    };
