import 'package:material_ui/material_ui.dart';
import 'package:window_manager/window_manager.dart' show DragToMoveArea;

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../platform/window_chrome.dart';
import '../theme/tokens.dart';
import '../widgets/icon_button.dart';
import '../widgets/status_mark.dart';
import 'pane_frame.dart';

enum DesktopPanelKind { files, changes }

String tabTitle(
  AppLocalizations l10n,
  LayoutTab tab,
  Map<int, TermInfo> terms,
) => tab.title ?? terminalTitle(l10n, terms[tab.root.panes.first.term]);

AgentStatus? tabStatus(LayoutTab tab, Map<int, TermInfo> terms) {
  final statuses = tab.root.panes.map((pane) {
    final term = terms[pane.term];
    return term?.state == TermState.exited ? AgentStatus.done : term?.status;
  }).toSet();
  return AgentStatus.values.where(statuses.contains).firstOrNull;
}

class DesktopTabRow extends StatelessWidget {
  const DesktopTabRow({
    super.key,
    required this.tabs,
    required this.terms,
    required this.active,
    required this.onSelect,
    required this.onRename,
    required this.onClose,
    required this.onReorder,
    this.onNewTab,
    this.focusNode,
    this.panel,
    this.onPanel,
  });

  final List<LayoutTab> tabs;
  final Map<int, TermInfo> terms;
  final String? active;
  final ValueChanged<String> onSelect;
  final ValueChanged<LayoutTab> onRename;
  final ValueChanged<LayoutTab> onClose;
  final void Function(String id, int newIndex) onReorder;
  final VoidCallback? onNewTab;
  final FocusNode? focusNode;
  final DesktopPanelKind? panel;
  final ValueChanged<DesktopPanelKind>? onPanel;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final windows = currentDesktopPlatform() == DesktopPlatform.windows;
    return Material(
      color: KrillColors.surfaceChrome,
      child: SizedBox(
        height: KrillSizes.barTop,
        child: LayoutBuilder(
          builder: (context, size) => Row(
            children: [
              Expanded(
                child: Align(
                  alignment: Alignment.bottomLeft,
                  child: SizedBox(
                    height: KrillSizes.tab,
                    child: ReorderableListView.builder(
                      scrollDirection: Axis.horizontal,
                      buildDefaultDragHandles: false,
                      itemCount: tabs.length,
                      proxyDecorator: (child, _, _) => child,
                      onReorderItem: (oldIndex, newIndex) =>
                          onReorder(tabs[oldIndex].id, newIndex),
                      itemBuilder: (context, index) {
                        final tab = tabs[index];
                        final selected = tab.id == active;
                        final status = tabStatus(tab, terms);
                        return ReorderableDragStartListener(
                          key: ValueKey(tab.id),
                          index: index,
                          child: Semantics(
                            selected: selected,
                            child: Ink(
                              decoration: BoxDecoration(
                                color: selected
                                    ? KrillColors.surfaceSheet
                                    : Colors.transparent,
                                borderRadius: const BorderRadius.vertical(
                                  top: Radius.circular(KrillRadius.tab),
                                ),
                              ),
                              child: InkWell(
                                focusNode: selected ? focusNode : null,
                                onTap: () => onSelect(tab.id),
                                onDoubleTap: () => onRename(tab),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    horizontal: KrillSpace.rowX,
                                  ),
                                  child: Row(
                                    spacing: KrillSpace.rowGap,
                                    children: [
                                      const Icon(
                                        Icons.terminal,
                                        size: KrillSizes.icon,
                                        color: KrillColors.textMuted,
                                      ),
                                      ConstrainedBox(
                                        constraints: const BoxConstraints(
                                          maxWidth: KrillSizes.tabTitleMax,
                                        ),
                                        child: Text(
                                          tabTitle(l10n, tab, terms),
                                          style: KrillType.uiLabel,
                                          overflow: TextOverflow.ellipsis,
                                          maxLines: 1,
                                        ),
                                      ),
                                      if (status != null)
                                        StatusMark(
                                          status,
                                          compact: true,
                                          highlighted: selected,
                                        ),
                                      if (selected)
                                        KrillIconButton(
                                          icon: Icons.close,
                                          label: l10n.d1_tab_close,
                                          onPressed: () => onClose(tab),
                                        ),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        );
                      },
                    ),
                  ),
                ),
              ),
              KrillIconButton(
                icon: Icons.add,
                label: l10n.d1_tab_new,
                onPressed: onNewTab,
                focusNode: active == null ? focusNode : null,
              ),
              if (size.maxWidth > KrillSizes.palette / 2) ...[
                _toggle(
                  l10n,
                  DesktopPanelKind.files,
                  size.maxWidth < KrillSizes.palette,
                ),
                _toggle(
                  l10n,
                  DesktopPanelKind.changes,
                  size.maxWidth < KrillSizes.palette,
                ),
              ],
              if (windows) ...[
                const DragToMoveArea(
                  child: SizedBox(
                    width: KrillSizes.railWindows,
                    height: KrillSizes.barTop,
                  ),
                ),
                const WindowChrome(),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _toggle(AppLocalizations l10n, DesktopPanelKind kind, bool compact) {
    final selected = panel == kind;
    final icon = kind == DesktopPanelKind.files
        ? Icons.folder_outlined
        : Icons.difference_outlined;
    final label = kind == DesktopPanelKind.files
        ? l10n.d1_panel_files
        : l10n.d1_panel_changes;
    final handler = onPanel;
    if (compact) {
      return KrillIconButton(
        icon: icon,
        label: label,
        selected: selected,
        onPressed: handler == null ? null : () => handler(kind),
      );
    }
    return TextButton.icon(
      onPressed: handler == null ? null : () => handler(kind),
      icon: Icon(icon, size: KrillSizes.icon),
      label: Text(label),
      style: TextButton.styleFrom(
        foregroundColor: KrillColors.textMuted,
        backgroundColor: selected
            ? KrillColors.overlaySelected
            : Colors.transparent,
        minimumSize: const Size(0, KrillSizes.control),
        padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
        textStyle: KrillType.uiLabel,
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
      ),
    );
  }
}
