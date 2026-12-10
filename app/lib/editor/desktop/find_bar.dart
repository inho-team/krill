import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import '../../l10n/app_localizations.dart';
import '../../theme/tokens.dart';

class EditorFindBar extends StatelessWidget implements PreferredSizeWidget {
  const EditorFindBar({
    super.key,
    required this.controller,
    required this.readOnly,
  });

  final CodeFindController controller;
  final bool readOnly;
  bool get _replacing => !readOnly && controller.value?.replaceMode == true;

  @override
  Size get preferredSize => Size.fromHeight(
    controller.value == null ? 0 : KrillSizes.rowMenu * (_replacing ? 2 : 1),
  );

  @override
  Widget build(BuildContext context) {
    final value = controller.value;
    if (value == null) return const SizedBox.shrink();
    final l10n = AppLocalizations.of(context);
    final material = MaterialLocalizations.of(context);
    return Align(
      alignment: Alignment.topRight,
      child: SizedBox(
        width: KrillSizes.panelSide,
        height: preferredSize.height,
        child: Material(
          color: KrillColors.surfacePopover,
          borderRadius: BorderRadius.circular(KrillRadius.row),
          child: Column(
            children: [
              SizedBox(
                height: KrillSizes.rowMenu,
                child: Row(
                  children: [
                    Expanded(
                      child: _field(
                        label: l10n.editor_find,
                        controller: controller.findInputController,
                        focus: controller.findInputFocusNode,
                        submit: controller.nextMatch,
                      ),
                    ),
                    Text(
                      '${value.result?.matches.length ?? 0}',
                      style: KrillType.uiMeta,
                    ),
                    _toggle(
                      l10n.editor_match_case,
                      'Aa',
                      value.option.caseSensitive,
                      controller.toggleCaseSensitive,
                    ),
                    _toggle(
                      l10n.editor_regex,
                      '.*',
                      value.option.regex,
                      controller.toggleRegex,
                    ),
                    _action(
                      material.previousPageTooltip,
                      Icons.keyboard_arrow_up,
                      controller.previousMatch,
                    ),
                    _action(
                      material.nextPageTooltip,
                      Icons.keyboard_arrow_down,
                      controller.nextMatch,
                    ),
                    if (!readOnly)
                      _action(
                        l10n.editor_replace,
                        Icons.find_replace,
                        controller.toggleMode,
                      ),
                    _action(
                      material.closeButtonTooltip,
                      Icons.close,
                      controller.close,
                    ),
                  ],
                ),
              ),
              if (_replacing)
                SizedBox(
                  height: KrillSizes.rowMenu,
                  child: Row(
                    children: [
                      Expanded(
                        child: _field(
                          label: l10n.editor_replace,
                          controller: controller.replaceInputController,
                          focus: controller.replaceInputFocusNode,
                          submit: controller.replaceMatch,
                        ),
                      ),
                      TextButton(
                        onPressed: controller.replaceMatch,
                        child: Text(l10n.editor_replace),
                      ),
                      TextButton(
                        onPressed: controller.replaceAllMatches,
                        child: Text(l10n.editor_replace_all),
                      ),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _field({
    required String label,
    required TextEditingController controller,
    required FocusNode focus,
    required VoidCallback submit,
  }) => TextField(
    controller: controller,
    focusNode: focus,
    style: KrillType.uiLabel,
    decoration: InputDecoration(hintText: label, isDense: true),
    onSubmitted: (_) => submit(),
  );

  Widget _toggle(
    String label,
    String text,
    bool selected,
    VoidCallback action,
  ) => _button(
    label,
    Text(text, style: KrillType.uiMeta),
    action,
    selected: selected,
  );

  Widget _action(String label, IconData icon, VoidCallback action) =>
      _button(label, Icon(icon, size: KrillSizes.icon), action);

  Widget _button(
    String label,
    Widget icon,
    VoidCallback action, {
    bool selected = false,
  }) => SizedBox.square(
    dimension: KrillSizes.control,
    child: IconButton(
      tooltip: label,
      onPressed: action,
      isSelected: selected,
      icon: icon,
      padding: EdgeInsets.zero,
      visualDensity: VisualDensity.compact,
    ),
  );
}
