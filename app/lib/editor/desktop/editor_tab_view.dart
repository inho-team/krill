import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../model/protocol.dart';
import '../../theme/tokens.dart';
import 'editor_tabs.dart';
import 'editor_view.dart';

class EditorTabView extends StatelessWidget {
  const EditorTabView({
    super.key,
    required this.tab,
    required this.onClose,
    this.onSave,
  });

  final EditorTab tab;
  final VoidCallback onClose;
  final VoidCallback? onSave;

  @override
  Widget build(BuildContext context) {
    if (tab.doc == null) {
      return const Center(child: CircularProgressIndicator());
    }
    return ColoredBox(
      color: KrillColors.surfaceSheet,
      child: Column(
        children: [
          if (onSave != null)
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: tab.doc!.readOnly ? null : onSave,
                child: Text(AppLocalizations.of(context).editor_save),
              ),
            ),
          Expanded(child: _view(tab.root)),
        ],
      ),
    );
  }

  Widget _view(EditorSplit split) => switch (split) {
    EditorLeaf() => EditorView(
      key: ObjectKey(split),
      doc: tab.doc!,
      revealLine: tab.line,
      revealCharacter: tab.character,
      onClose: onClose,
      onSave: onSave,
    ),
    EditorBranch() => Flex(
      direction: split.direction == SplitDir.row
          ? Axis.horizontal
          : Axis.vertical,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Expanded(child: _view(split.first)),
        Expanded(child: _view(split.second)),
      ],
    ),
  };
}
