import 'package:material_ui/material_ui.dart';
import 'package:window_manager/window_manager.dart' show DragToMoveArea;

import '../l10n/app_localizations.dart';
import '../model/agents.dart';
import '../model/protocol.dart';
import '../platform/window_chrome.dart';
import '../theme/tokens.dart';
import '../widgets/icon_button.dart';
import '../widgets/status_mark.dart';
import 'pane_frame.dart';

class DesktopSidebar extends StatefulWidget {
  const DesktopSidebar({
    super.key,
    required this.width,
    required this.spaces,
    required this.selected,
    required this.groups,
    required this.footer,
    required this.onChooseSpace,
    required this.onChooseAgent,
    required this.onPin,
    required this.onNewSpace,
    required this.onCollapse,
    required this.onResize,
    this.onSearch,
    this.onGoTo,
    this.onInbox,
    this.inboxCount = 0,
    this.searchFocus,
    this.branch,
  });

  final double width;
  final List<Space> spaces;
  final String? selected;
  final List<AgentGroup> groups;
  final Widget footer;
  final String? branch;
  final ValueChanged<String> onChooseSpace;
  final ValueChanged<int> onChooseAgent;
  final ValueChanged<int> onPin;
  final VoidCallback onNewSpace;
  final VoidCallback onCollapse;
  final ValueChanged<double> onResize;
  final VoidCallback? onSearch;
  final VoidCallback? onGoTo;
  final VoidCallback? onInbox;
  final int inboxCount;
  final FocusNode? searchFocus;

  @override
  State<DesktopSidebar> createState() => _DesktopSidebarState();
}

class _DesktopSidebarState extends State<DesktopSidebar> {
  final Set<AgentGroupKind> _collapsed = {AgentGroupKind.idle};

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final windows = currentDesktopPlatform() == DesktopPlatform.windows;
    return SizedBox(
      width: widget.width,
      child: Material(
        color: KrillColors.surfaceChrome,
        child: Stack(
          children: [
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SizedBox(
                  height: KrillSizes.barTop,
                  child: Row(
                    children: [
                      if (windows)
                        const Expanded(
                          child: DragToMoveArea(child: SizedBox.expand()),
                        )
                      else ...[
                        const WindowChrome(),
                        const Spacer(),
                      ],
                      KrillIconButton(
                        icon: Icons.chevron_left,
                        label: l10n.d1_sidebar_collapse,
                        onPressed: widget.onCollapse,
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: KrillSpace.rowX,
                  ),
                  child: Row(
                    spacing: KrillSpace.rowGap,
                    children: [
                      Expanded(
                        child: InkWell(
                          focusNode: widget.searchFocus,
                          borderRadius: const BorderRadius.all(
                            Radius.circular(KrillRadius.tab),
                          ),
                          onTap: widget.onSearch,
                          child: Container(
                            height: KrillSizes.control,
                            padding: const EdgeInsets.symmetric(
                              horizontal: KrillSpace.rowX,
                            ),
                            decoration: BoxDecoration(
                              border: Border.all(
                                color: KrillColors.borderControl,
                              ),
                              borderRadius: const BorderRadius.all(
                                Radius.circular(KrillRadius.tab),
                              ),
                            ),
                            child: Row(
                              spacing: KrillSpace.rowGap,
                              children: [
                                const Icon(
                                  Icons.search,
                                  size: KrillSizes.icon,
                                  color: KrillColors.textMuted,
                                ),
                                Expanded(
                                  child: Text(
                                    l10n.d1_sidebar_search_placeholder,
                                    overflow: TextOverflow.ellipsis,
                                    style: KrillType.uiMeta,
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                      if (widget.onInbox case final openInbox?)
                        DesktopInboxButton(
                          count: widget.inboxCount,
                          onPressed: openInbox,
                        ),
                      KrillIconButton(
                        icon: Icons.near_me_outlined,
                        label: l10n.d1_sidebar_goto_a11y,
                        onPressed: widget.onGoTo,
                      ),
                    ],
                  ),
                ),
                Expanded(
                  child: SingleChildScrollView(
                    padding: const EdgeInsets.all(KrillSpace.rowX),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        _SectionTitle(
                          label: l10n.d1_spaces_header,
                          action: KrillIconButton(
                            icon: Icons.add,
                            label: l10n.d1_spaces_new,
                            onPressed: widget.onNewSpace,
                          ),
                        ),
                        for (final space in widget.spaces)
                          _SpaceRow(
                            key: ValueKey(space.id),
                            space: space,
                            selected: space.id == widget.selected,
                            branch: space.id == widget.selected
                                ? widget.branch
                                : null,
                            onTap: () => widget.onChooseSpace(space.id),
                          ),
                        const SizedBox(height: KrillSpace.paneGap),
                        _SectionTitle(label: l10n.d1_agents_header),
                        if (widget.groups.isEmpty)
                          Tooltip(
                            message: l10n.d1_agents_empty_tooltip,
                            child: Padding(
                              padding: const EdgeInsets.all(KrillSpace.rowX),
                              child: Text(
                                l10n.d1_agents_empty,
                                style: KrillType.uiMeta,
                              ),
                            ),
                          ),
                        for (final group in widget.groups) ...[
                          _groupHeader(l10n, group),
                          if (!_collapsed.contains(group.kind))
                            for (final term in group.terms)
                              _AgentRow(
                                key: ValueKey(term.id),
                                term: term,
                                onTap: () => widget.onChooseAgent(term.id),
                                onPin: () => widget.onPin(term.id),
                              ),
                        ],
                      ],
                    ),
                  ),
                ),
                const Divider(height: KrillSizes.border),
                SizedBox(height: KrillSizes.rowMenu, child: widget.footer),
              ],
            ),
            Positioned(
              right: 0,
              top: 0,
              bottom: 0,
              width: KrillSpace.paneGap,
              child: MouseRegion(
                cursor: SystemMouseCursors.resizeColumn,
                child: GestureDetector(
                  behavior: HitTestBehavior.translucent,
                  onHorizontalDragUpdate: (event) =>
                      widget.onResize(event.delta.dx),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _groupHeader(AppLocalizations l10n, AgentGroup group) {
    final pinned = group.kind == AgentGroupKind.pinned;
    final status = pinned ? null : AgentStatus.values.byName(group.kind.name);
    final collapsed = _collapsed.contains(group.kind);
    final label = status == null
        ? l10n.common_status_pinned
        : statusLabel(l10n, status);
    final color = status == null ? KrillColors.textMuted : statusColor(status);
    return SizedBox(
      height: KrillSizes.rowMenu,
      child: Row(
        children: [
          Expanded(
            child: InkWell(
              onTap: () => setState(() {
                if (!_collapsed.remove(group.kind)) _collapsed.add(group.kind);
              }),
              child: Row(
                children: [
                  Icon(
                    collapsed ? Icons.chevron_right : Icons.expand_more,
                    size: KrillSizes.icon,
                    color: color,
                  ),
                  Expanded(
                    child: Text(
                      l10n.d1_agents_section_a11y(group.terms.length, label),
                      overflow: TextOverflow.ellipsis,
                      style: KrillType.uiMeta.copyWith(color: color),
                    ),
                  ),
                ],
              ),
            ),
          ),
          if (status == AgentStatus.blocked)
            KrillIconButton(
              icon: Icons.arrow_forward,
              label: l10n.d1_agents_goto_blocked,
              onPressed: () => widget.onChooseAgent(group.terms.first.id),
            ),
        ],
      ),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle({required this.label, this.action});

  final String label;
  final Widget? action;

  @override
  Widget build(BuildContext context) => SizedBox(
    height: KrillSizes.rowMenu,
    child: Row(
      children: [
        Expanded(child: Text(label, style: KrillType.uiMeta)),
        ?action,
      ],
    ),
  );
}

class _SpaceRow extends StatelessWidget {
  const _SpaceRow({
    super.key,
    required this.space,
    required this.selected,
    required this.onTap,
    this.branch,
  });

  final Space space;
  final bool selected;
  final String? branch;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Semantics(
    selected: selected,
    child: Ink(
      decoration: BoxDecoration(
        color: selected ? KrillColors.overlaySelected : Colors.transparent,
        borderRadius: const BorderRadius.all(Radius.circular(KrillRadius.row)),
      ),
      child: InkWell(
        onTap: onTap,
        borderRadius: const BorderRadius.all(Radius.circular(KrillRadius.row)),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
          child: SizedBox(
            height: KrillSizes.rowList,
            child: Row(
              spacing: KrillSpace.rowGap,
              children: [
                SpaceGlyph(space.name),
                Expanded(
                  child: Text(
                    space.name,
                    style: KrillType.uiBody.copyWith(
                      color: selected
                          ? KrillColors.textPrimary
                          : KrillColors.textMuted,
                    ),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                if (branch case final String name)
                  Flexible(
                    child: Text(
                      name,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: KrillType.uiMeta,
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    ),
  );
}

class SpaceGlyph extends StatelessWidget {
  const SpaceGlyph(this.name, {super.key});

  final String name;

  @override
  Widget build(BuildContext context) => SizedBox.square(
    dimension: KrillSizes.statusChip,
    child: DecoratedBox(
      decoration: const BoxDecoration(
        color: KrillColors.surfaceRaised,
        borderRadius: BorderRadius.all(Radius.circular(KrillRadius.chip)),
      ),
      child: Center(
        child: Text(
          name.characters.firstOrNull?.toUpperCase() ?? ' ',
          style: KrillType.uiChip,
        ),
      ),
    ),
  );
}

class _AgentRow extends StatefulWidget {
  const _AgentRow({
    super.key,
    required this.term,
    required this.onTap,
    required this.onPin,
  });

  final TermInfo term;
  final VoidCallback onTap;
  final VoidCallback onPin;

  @override
  State<_AgentRow> createState() => _AgentRowState();
}

class _AgentRowState extends State<_AgentRow> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final term = widget.term;
    final status = term.status ?? AgentStatus.idle;
    final name = terminalTitle(l10n, term);
    final observed = term.statusChangedAt;
    final elapsed = observed == null
        ? null
        : DateTime.now().difference(observed);
    return MouseRegion(
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: InkWell(
        onTap: widget.onTap,
        borderRadius: const BorderRadius.all(Radius.circular(KrillRadius.row)),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
          child: SizedBox(
            height: KrillSizes.rowList,
            child: Row(
              spacing: KrillSpace.rowGap,
              children: [
                const Icon(
                  Icons.smart_toy_outlined,
                  size: KrillSizes.icon,
                  color: KrillColors.textMuted,
                ),
                Expanded(
                  child: Text(
                    name,
                    overflow: TextOverflow.ellipsis,
                    style: status == AgentStatus.idle
                        ? KrillType.uiBody.copyWith(
                            color: KrillColors.textMuted,
                          )
                        : KrillType.uiBody,
                  ),
                ),
                if (_hovered)
                  KrillIconButton(
                    icon: Icons.push_pin_outlined,
                    label: l10n.d1_agent_pin,
                    onPressed: widget.onPin,
                  )
                else if (elapsed != null)
                  Text(_elapsed(elapsed), style: KrillType.uiMeta),
                StatusMark(status, compact: true, highlighted: _hovered),
              ],
            ),
          ),
        ),
      ),
    );
  }

  String _elapsed(Duration time) => switch (time) {
    Duration(inDays: final int days) when days > 0 => '${days}d',
    Duration(inHours: final int hours) when hours > 0 => '${hours}h',
    Duration(inMinutes: final int minutes) when minutes > 0 => '${minutes}m',
    _ => '<1m',
  };
}

class DesktopInboxButton extends StatelessWidget {
  const DesktopInboxButton({
    super.key,
    required this.count,
    required this.onPressed,
  });

  final int count;
  final VoidCallback onPressed;

  @override
  Widget build(BuildContext context) => Badge(
    isLabelVisible: count > 0,
    alignment: AlignmentDirectional.bottomEnd,
    offset: Offset.zero,
    backgroundColor: KrillColors.statusBlockedChip,
    textColor: KrillColors.statusBlocked,
    textStyle: KrillType.uiChip,
    label: ExcludeSemantics(child: Text('$count')),
    child: KrillIconButton(
      icon: Icons.inbox_outlined,
      label: AppLocalizations.of(context).inbox_button_label(count),
      onPressed: onPressed,
    ),
  );
}
