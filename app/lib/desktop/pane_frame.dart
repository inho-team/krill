import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../src/rust/api/session.dart';
import '../terminal/terminal_pane.dart';
import '../theme/tokens.dart';
import '../widgets/icon_button.dart';
import '../widgets/status_mark.dart';
import 'phone_size_strip.dart';

String terminalTitle(AppLocalizations l10n, TermInfo? term) =>
    term?.label ??
    switch (term?.agent) {
      'codex' => 'Codex',
      'claude' => 'Claude',
      final String name => name,
      null => l10n.d1_tab_default_name,
    };

class PaneFrame extends StatefulWidget {
  const PaneFrame({
    super.key,
    required this.term,
    required this.session,
    required this.focused,
    required this.focusNode,
    required this.onFocus,
    required this.onSplit,
    required this.onClose,
    required this.onZoom,
    required this.onReclaim,
    required this.onRestoreAll,
    this.branch,
    this.zoomed = false,
    this.reconnecting = false,
    this.onKeyEvent,
  });

  final TermInfo? term;
  final Session? session;
  final bool focused;
  final FocusNode? focusNode;
  final VoidCallback onFocus;
  final ValueChanged<SplitDir> onSplit;
  final VoidCallback onClose;
  final VoidCallback onZoom;
  final Future<void> Function() onReclaim;
  final Future<void> Function() onRestoreAll;
  final String? branch;
  final bool zoomed;
  final bool reconnecting;
  final FocusOnKeyEventCallback? onKeyEvent;

  @override
  State<PaneFrame> createState() => _PaneFrameState();
}

enum _PaneAction { splitRight, splitDown, zoom, close }

class _PaneFrameState extends State<PaneFrame> {
  bool _hovered = false;

  void _action(_PaneAction action) {
    switch (action) {
      case _PaneAction.splitRight:
        widget.onSplit(SplitDir.row);
      case _PaneAction.splitDown:
        widget.onSplit(SplitDir.column);
      case _PaneAction.zoom:
        widget.onZoom();
      case _PaneAction.close:
        widget.onClose();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final term = widget.term;
    final session = widget.session;
    final mode = term?.size.mode ?? SizeMode.desktop;
    final exited = term?.state == TermState.exited;
    final status = exited ? AgentStatus.done : term?.status;
    final title = terminalTitle(l10n, term);
    final shade = widget.focused ? 1.0 : KrillSizes.paneInactiveOpacity;
    return MouseRegion(
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: DecoratedBox(
        position: DecorationPosition.foreground,
        decoration: BoxDecoration(
          borderRadius: const BorderRadius.all(
            Radius.circular(KrillRadius.sheet),
          ),
          border: Border.all(
            color: widget.focused
                ? KrillColors.accentBase
                : KrillColors.borderDefault,
          ),
        ),
        child: ClipRRect(
          borderRadius: const BorderRadius.all(
            Radius.circular(KrillRadius.sheet),
          ),
          child: ColoredBox(
            color: KrillColors.surfaceSheet,
            child: Opacity(
              opacity: shade,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Material(
                    color: KrillColors.surfaceChrome,
                    child: InkWell(
                      onTap: widget.onFocus,
                      child: Padding(
                        padding: const EdgeInsets.symmetric(
                          horizontal: KrillSpace.rowX,
                        ),
                        child: SizedBox(
                          height: KrillSizes.rowMenu,
                          child: LayoutBuilder(
                            builder: (context, constraints) => Row(
                              spacing: KrillSpace.rowGap,
                              children: [
                                Icon(
                                  term?.agent == null
                                      ? Icons.terminal
                                      : Icons.smart_toy_outlined,
                                  size: KrillSizes.icon,
                                  color: KrillColors.textMuted,
                                ),
                                Expanded(
                                  child: Text.rich(
                                    TextSpan(
                                      text: title,
                                      children: [
                                        if (term?.cwd case final String path)
                                          TextSpan(
                                            text: ' · ${_shortPath(path)}',
                                            style: KrillType.uiMeta,
                                          ),
                                        if (widget.branch
                                            case final String branch)
                                          TextSpan(
                                            text: ' · $branch',
                                            style: KrillType.uiMeta,
                                          ),
                                      ],
                                    ),
                                    maxLines: 1,
                                    overflow: TextOverflow.ellipsis,
                                    style: KrillType.uiLabel,
                                  ),
                                ),
                                if (status != null)
                                  StatusMark(status, compact: !_hovered),
                                if (_hovered || widget.focused)
                                  _controls(l10n, constraints.maxWidth),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                  ),
                  if (!exited && mode != SizeMode.desktop)
                    PhoneSizeStrip(
                      mode: mode,
                      onReclaim: widget.onReclaim,
                      onRestoreAll: widget.onRestoreAll,
                    ),
                  Expanded(
                    child: exited
                        ? _ExitedPane(term: term!)
                        : (session != null && term != null
                              ? TerminalPane(
                                  key: ValueKey(term.id),
                                  session: session,
                                  termId: term.id,
                                  cwd: term.cwd,
                                  inputBlocked: mode == SizeMode.phoneDriving,
                                  onFocus: widget.onFocus,
                                  focusNode: widget.focusNode,
                                  connectionInterrupted: widget.reconnecting,
                                  onKeyEvent: widget.onKeyEvent,
                                )
                              : const SizedBox.expand()),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _controls(AppLocalizations l10n, double width) {
    if (width < KrillSizes.panelMin) return _menu(l10n);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        KrillIconButton(
          icon: Icons.vertical_split_outlined,
          label: l10n.d1_pane_split_right,
          onPressed: () => _action(_PaneAction.splitRight),
        ),
        KrillIconButton(
          icon: Icons.horizontal_split_outlined,
          label: l10n.d1_pane_split_down,
          onPressed: () => _action(_PaneAction.splitDown),
        ),
        KrillIconButton(
          icon: widget.zoomed ? Icons.fullscreen_exit : Icons.fullscreen,
          label: widget.zoomed ? l10n.d1_pane_unzoom : l10n.d1_pane_zoom,
          onPressed: () => _action(_PaneAction.zoom),
        ),
        KrillIconButton(
          icon: Icons.close,
          label: l10n.d1_pane_close,
          onPressed: () => _action(_PaneAction.close),
        ),
      ],
    );
  }

  Widget _menu(AppLocalizations l10n) => SizedBox.square(
    dimension: KrillSizes.control,
    child: PopupMenuButton<_PaneAction>(
      padding: EdgeInsets.zero,
      tooltip: l10n.common_more,
      color: KrillColors.surfacePopover,
      icon: const Icon(
        Icons.more_horiz,
        size: KrillSizes.icon,
        color: KrillColors.textMuted,
      ),
      popUpAnimationStyle: AnimationStyle.noAnimation,
      onSelected: _action,
      itemBuilder: (context) => [
        PopupMenuItem(
          value: _PaneAction.splitRight,
          child: Text(l10n.d1_pane_split_right),
        ),
        PopupMenuItem(
          value: _PaneAction.splitDown,
          child: Text(l10n.d1_pane_split_down),
        ),
        PopupMenuItem(
          value: _PaneAction.zoom,
          child: Text(widget.zoomed ? l10n.d1_pane_unzoom : l10n.d1_pane_zoom),
        ),
        PopupMenuItem(
          value: _PaneAction.close,
          child: Text(l10n.d1_pane_close),
        ),
      ],
    ),
  );
}

class _ExitedPane extends StatelessWidget {
  const _ExitedPane({required this.term});

  final TermInfo term;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(l10n.common_status_done, style: KrillType.uiTitle),
          if (term.exitCode case final int code)
            Text(l10n.d1_pane_exit_code(code), style: KrillType.uiMeta)
          else if (term.exitSignal case final int signal)
            Text(l10n.d1_pane_exit_signal(signal), style: KrillType.uiMeta),
        ],
      ),
    );
  }
}

String _shortPath(String path) {
  final parts = path.split('/');
  if (parts.length < 3 ||
      parts.first.isNotEmpty ||
      !const {'Users', 'home'}.contains(parts[1])) {
    return path;
  }
  return ['~', ...parts.skip(3)].join('/');
}
