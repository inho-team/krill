import 'package:material_ui/material_ui.dart';
import 'package:window_manager/window_manager.dart' show DragToMoveArea;

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../platform/window_chrome.dart';
import '../theme/tokens.dart';
import '../widgets/icon_button.dart';
import '../widgets/status_mark.dart';
import 'sidebar.dart';

class DesktopRail extends StatelessWidget {
  const DesktopRail({
    super.key,
    required this.spaces,
    required this.selected,
    required this.terms,
    required this.footer,
    required this.onChooseSpace,
    required this.onExpand,
    this.onSearch,
    this.onGoTo,
    this.onInbox,
    this.inboxCount = 0,
    this.searchFocus,
  });

  final List<Space> spaces;
  final String? selected;
  final Map<int, TermInfo> terms;
  final Widget footer;
  final ValueChanged<String> onChooseSpace;
  final VoidCallback onExpand;
  final VoidCallback? onSearch;
  final VoidCallback? onGoTo;
  final VoidCallback? onInbox;
  final int inboxCount;
  final FocusNode? searchFocus;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final windows = currentDesktopPlatform() == DesktopPlatform.windows;
    return SizedBox(
      width: windows ? KrillSizes.railWindows : KrillSizes.railMacos,
      child: Material(
        color: KrillColors.surfaceChrome,
        child: Column(
          children: [
            if (windows)
              const DragToMoveArea(
                child: SizedBox(
                  width: double.infinity,
                  height: KrillSizes.barTop,
                ),
              )
            else
              const WindowChrome(),
            Flex(
              direction: windows ? Axis.vertical : Axis.horizontal,
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                KrillIconButton(
                  icon: Icons.search,
                  label: l10n.d1_sidebar_search_placeholder,
                  onPressed: onSearch,
                  focusNode: searchFocus,
                ),
                KrillIconButton(
                  icon: Icons.near_me_outlined,
                  label: l10n.d1_sidebar_goto_a11y,
                  onPressed: onGoTo,
                ),
              ],
            ),
            if (onInbox case final openInbox?)
              DesktopInboxButton(count: inboxCount, onPressed: openInbox),
            KrillIconButton(
              icon: Icons.chevron_right,
              label: l10n.d1_sidebar_expand,
              onPressed: onExpand,
            ),
            Expanded(
              child: ListView.builder(
                itemCount: spaces.length,
                itemBuilder: (context, index) {
                  final space = spaces[index];
                  final statuses = space.tabs
                      .expand((tab) => tab.root.panes)
                      .map((pane) => terms[pane.term]?.status);
                  final status = statuses.contains(AgentStatus.blocked)
                      ? AgentStatus.blocked
                      : statuses.contains(AgentStatus.done)
                      ? AgentStatus.done
                      : null;
                  final label = status == null
                      ? space.name
                      : l10n.d1_rail_cell_a11y(
                          space.name,
                          statusLabel(l10n, status),
                        );
                  return Tooltip(
                    message: label,
                    child: Semantics(
                      selected: selected == space.id,
                      child: Ink(
                        color: selected == space.id
                            ? KrillColors.overlaySelected
                            : Colors.transparent,
                        child: InkWell(
                          onTap: () => onChooseSpace(space.id),
                          child: SizedBox(
                            height: KrillSizes.rowList,
                            child: Row(
                              mainAxisAlignment: MainAxisAlignment.center,
                              spacing: KrillSpace.rowGap,
                              children: [
                                SpaceGlyph(space.name),
                                if (status != null)
                                  StatusMark(status, compact: true),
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
            const Divider(height: KrillSizes.border),
            SizedBox(height: KrillSizes.rowMenu, child: footer),
          ],
        ),
      ),
    );
  }
}
