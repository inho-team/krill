import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import '../../../theme/tokens.dart';
import 'intel_commands.dart';
import 'popup_layer.dart';

class IntelSelectionToolbar implements SelectionToolbarController {
  IntelSelectionToolbar({
    required this.popups,
    required this.commands,
    required this.onOpen,
  });
  final PopupLayer popups;
  final List<IntelCommand> Function() commands;
  final ValueChanged<Offset> onOpen;

  @override
  void show({
    required BuildContext context,
    required CodeLineEditingController controller,
    required TextSelectionToolbarAnchors anchors,
    Rect? renderRect,
    required LayerLink layerLink,
    required ValueNotifier<bool> visibility,
  }) {
    onOpen(anchors.primaryAnchor);
    final entries = commands();
    if (entries.isEmpty) return;
    final at = anchors.primaryAnchor;
    popups.show(
      'menu',
      Rect.fromLTWH(at.dx, at.dy, 0, 0),
      IntelContextMenu(commands: entries, onClose: () => hide(context)),
    );
  }

  @override
  void hide(BuildContext context) => popups.hide('menu');
}

class IntelContextMenu extends StatelessWidget {
  const IntelContextMenu({
    super.key,
    required this.commands,
    required this.onClose,
  });
  final List<IntelCommand> commands;
  final VoidCallback onClose;

  @override
  Widget build(BuildContext context) => SizedBox(
    width: 310,
    child: ConstrainedBox(
      constraints: const BoxConstraints(maxHeight: 360),
      child: ListView.builder(
        shrinkWrap: true,
        padding: EdgeInsets.zero,
        itemExtent: KrillSizes.rowMenu,
        itemCount: commands.length,
        itemBuilder: (context, index) {
          final command = commands[index];
          return InkWell(
            onTap: () {
              onClose();
              command.run();
            },
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
              child: Row(
                spacing: KrillSpace.rowGap,
                children: [
                  Expanded(
                    child: Text(command.label, overflow: TextOverflow.ellipsis),
                  ),
                  if (command.hint case final key?)
                    Text(key, style: KrillType.uiMeta),
                ],
              ),
            ),
          );
        },
      ),
    ),
  );
}
