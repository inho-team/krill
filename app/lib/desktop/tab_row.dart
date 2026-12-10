import 'package:material_ui/material_ui.dart';
import 'package:window_manager/window_manager.dart' show DragToMoveArea;

import '../editor/desktop/editor_tabs.dart';
import '../editor/desktop/path_links.dart';
import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../platform/window_chrome.dart';
import '../theme/tokens.dart';
import '../widgets/icon_button.dart';
import '../widgets/status_mark.dart';
import 'pane_frame.dart';

enum DesktopPanelKind {
  files,
  changes,
  search,
  problems,
  references,
  hierarchy;

  bool get isEditorPanel => this != files && this != changes;

  (IconData, String) presentation(AppLocalizations l10n) => switch (this) {
    files => (Icons.folder_outlined, l10n.d1_panel_files),
    changes => (Icons.account_tree_outlined, l10n.scm_source_control),
    search => (Icons.search, l10n.editor_search),
    problems => (Icons.error_outline, l10n.editor_problems),
    references => (Icons.find_in_page_outlined, l10n.editor_references),
    hierarchy => (Icons.account_tree_outlined, l10n.editor_hierarchy),
  };
}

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
    this.showProblems = false,
    this.editorTabs = const [],
    this.activeEditor,
    this.onEditorSelect,
    this.onEditorClose,
    this.onEditorSplit,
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
  final bool showProblems;
  final List<EditorTab> editorTabs;
  final String? activeEditor;
  final ValueChanged<String>? onEditorSelect, onEditorClose;
  final void Function(String id, SplitDir direction)? onEditorSplit;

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
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    if (windows)
                      const Expanded(
                        child: DragToMoveArea(child: SizedBox.expand()),
                      )
                    else
                      const Spacer(),
                    SizedBox(
                      height: KrillSizes.tab,
                      child: CustomScrollView(
                        scrollDirection: Axis.horizontal,
                        slivers: [
                          SliverReorderableList(
                            itemCount: tabs.length,
                            proxyDecorator: (child, _, _) => child,
                            onReorderItem: (oldIndex, newIndex) =>
                                onReorder(tabs[oldIndex].id, newIndex),
                            itemBuilder: (_, index) => _tab(l10n, index),
                          ),
                          SliverList.list(
                            children: [
                              for (final editor in editorTabs)
                                _editorTab(l10n, editor),
                            ],
                          ),
                          if (windows)
                            const SliverFillRemaining(
                              hasScrollBody: false,
                              child: DragToMoveArea(child: SizedBox.shrink()),
                            ),
                        ],
                      ),
                    ),
                  ],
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
                if (showProblems) _toggle(l10n, DesktopPanelKind.search, true),
                if (showProblems)
                  _toggle(
                    l10n,
                    DesktopPanelKind.problems,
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

  Widget _tab(AppLocalizations l10n, int index) {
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
            color: selected ? KrillColors.surfaceSheet : Colors.transparent,
            borderRadius: const BorderRadius.vertical(
              top: Radius.circular(KrillRadius.tab),
            ),
          ),
          child: InkWell(
            focusNode: selected ? focusNode : null,
            onTap: () => onSelect(tab.id),
            onDoubleTap: () => onRename(tab),
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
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
                    StatusMark(status, compact: true, highlighted: selected),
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
  }

  Widget _editorTab(AppLocalizations l10n, EditorTab tab) {
    final selected = tab.id == activeEditor;
    final basename = editorBasename(tab.kind.path);
    final title = tab.kind is GitLogTab
        ? l10n.scm_log_title(basename)
        : basename;
    final dirty = tab.doc?.dirty == true;
    return Semantics(
      selected: selected,
      child: Ink(
        decoration: BoxDecoration(
          color: selected ? KrillColors.surfaceSheet : Colors.transparent,
          borderRadius: const BorderRadius.vertical(
            top: Radius.circular(KrillRadius.tab),
          ),
        ),
        child: InkWell(
          focusNode: selected ? focusNode : null,
          onTap: () => onEditorSelect?.call(tab.id),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
            child: Row(
              spacing: KrillSpace.rowGap,
              children: [
                Icon(
                  tab.kind is FileTab ? Icons.code : Icons.difference_outlined,
                  size: KrillSizes.icon,
                  color: KrillColors.textMuted,
                ),
                ConstrainedBox(
                  constraints: const BoxConstraints(
                    maxWidth: KrillSizes.tabTitleMax,
                  ),
                  child: Text(
                    dirty ? '$title •' : title,
                    style: KrillType.uiLabel,
                    overflow: TextOverflow.ellipsis,
                    maxLines: 1,
                  ),
                ),
                if (selected && onEditorSplit != null)
                  PopupMenuButton<SplitDir>(
                    padding: EdgeInsets.zero,
                    iconSize: KrillSizes.icon,
                    icon: const Icon(Icons.splitscreen_outlined),
                    onSelected: (dir) => onEditorSplit?.call(tab.id, dir),
                    itemBuilder: (context) => [
                      PopupMenuItem(
                        value: SplitDir.row,
                        child: Text(l10n.d1_pane_split_right),
                      ),
                      PopupMenuItem(
                        value: SplitDir.column,
                        child: Text(l10n.d1_pane_split_down),
                      ),
                    ],
                  ),
                if (selected)
                  KrillIconButton(
                    icon: Icons.close,
                    label: l10n.d1_tab_close,
                    onPressed: () => onEditorClose?.call(tab.id),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _toggle(AppLocalizations l10n, DesktopPanelKind kind, bool compact) {
    final selected = panel == kind;
    final (icon, label) = kind.presentation(l10n);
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
