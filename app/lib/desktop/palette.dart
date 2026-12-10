import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../theme/tokens.dart';
import '../widgets/icon_button.dart';
import 'fuzzy.dart';

enum PaletteGroup { recent, tab, pane, space, agent, window, editor, app }

class PaletteEntry {
  const PaletteEntry({
    required this.group,
    required this.title,
    required this.action,
    this.id,
    this.hint,
  });

  final PaletteGroup group;
  final String title;
  final FutureOr<void> Function() action;
  final String? id;
  final String? hint;
}

Future<T?> showDesktopPopup<T>(
  BuildContext context,
  Widget Function(BuildContext) builder,
) => showGeneralDialog<T>(
  context: context,
  transitionDuration: Duration.zero,
  barrierDismissible: true,
  barrierLabel: AppLocalizations.of(context).common_close,
  barrierColor: Colors.transparent,
  pageBuilder: (context, _, _) => SafeArea(
    child: Align(
      alignment: Alignment.topCenter,
      child: Padding(
        padding: const EdgeInsets.only(
          top: KrillSpace.paletteTop,
          left: KrillSpace.mobileEdge,
          right: KrillSpace.mobileEdge,
        ),
        child: builder(context),
      ),
    ),
  ),
);

class CommandPalette extends StatefulWidget {
  const CommandPalette({
    super.key,
    required this.entries,
    required this.onClose,
    this.onSelected,
  });

  final List<PaletteEntry> entries;
  final VoidCallback onClose;
  final ValueChanged<PaletteEntry>? onSelected;

  @override
  State<CommandPalette> createState() => _CommandPaletteState();
}

class _CommandPaletteState extends State<CommandPalette> {
  String _query = '';
  int _current = 0;
  final _scroll = ScrollController();

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  void _select(PaletteEntry entry) {
    final selected = widget.onSelected;
    if (selected != null) {
      selected(entry);
    } else {
      widget.onClose();
      unawaited(Future<void>.sync(entry.action));
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final groups = <PaletteGroup, List<(PaletteEntry, FuzzyMatch)>>{};
    for (final entry in widget.entries) {
      final match = fuzzyMatch(_query, entry.title);
      if (match != null) (groups[entry.group] ??= []).add((entry, match));
    }
    final rows = <Object>[];
    final rowIndexes = <int>[];
    final entries = <PaletteEntry>[];
    for (final group in PaletteGroup.values) {
      final matched = groups[group];
      if (matched == null) continue;
      if (_query.isNotEmpty) {
        matched.sort((a, b) => b.$2.score.compareTo(a.$2.score));
      }
      rows.add(group);
      for (final (entry, match) in matched) {
        rowIndexes.add(rows.length);
        rows.add((entry, match, entries.length));
        entries.add(entry);
      }
    }
    final current = _current.clamp(0, entries.isEmpty ? 0 : entries.length - 1);
    return SearchPopup(
      onClose: widget.onClose,
      closeLabel: l10n.d2_palette_close,
      placeholder: l10n.d2_palette_placeholder,
      inputLabel: l10n.d2_palette_input_a11y,
      onChanged: (value) {
        setState(() {
          _query = value.trim();
          _current = 0;
        });
        if (_scroll.hasClients) _scroll.jumpTo(0);
      },
      onMove: (step) {
        if (entries.isEmpty) return;
        final next = (current + step).clamp(0, entries.length - 1);
        setState(() => _current = next);
        revealPopupRow(_scroll, rowIndexes[next]);
      },
      onAccept: () {
        if (entries.isNotEmpty) _select(entries[current]);
      },
      body: entries.isEmpty
          ? PopupEmpty(l10n.d2_empty_palette)
          : ConstrainedBox(
              constraints: const BoxConstraints(
                maxHeight: KrillSizes.paletteVisibleRows * KrillSizes.rowMenu,
              ),
              child: ListView.builder(
                controller: _scroll,
                padding: EdgeInsets.zero,
                shrinkWrap: true,
                itemExtent: KrillSizes.rowMenu,
                itemCount: rows.length,
                itemBuilder: (context, index) {
                  final row = rows[index];
                  if (row is PaletteGroup) {
                    return PopupGroupLabel(_groupName(l10n, row));
                  }
                  final (entry, match, position) =
                      row as (PaletteEntry, FuzzyMatch, int);
                  return PopupResultRow(
                    title: entry.title,
                    detail: entry.hint,
                    detailColor: KrillColors.textMuted,
                    match: match,
                    selected: current == position,
                    onTap: () => _select(entry),
                    onHover: () => setState(() => _current = position),
                  );
                },
              ),
            ),
      footer: _query.isEmpty ? null : l10n.d2_live_results(entries.length),
    );
  }
}

String _groupName(AppLocalizations l10n, PaletteGroup group) => switch (group) {
  PaletteGroup.recent => l10n.d2_group_recent,
  PaletteGroup.tab => l10n.d2_group_tab,
  PaletteGroup.pane => l10n.d2_group_pane,
  PaletteGroup.space => l10n.d2_group_space,
  PaletteGroup.agent => l10n.d2_group_agent,
  PaletteGroup.window => l10n.d2_group_window,
  PaletteGroup.editor => l10n.editor_group,
  PaletteGroup.app => l10n.d2_group_app,
};

void revealPopupRow(ScrollController controller, int row) {
  if (!controller.hasClients) return;
  final position = controller.position;
  final top = row * KrillSizes.rowMenu;
  final bottom = top + KrillSizes.rowMenu;
  if (top < position.pixels) {
    controller.jumpTo(top);
  } else if (bottom > position.pixels + position.viewportDimension) {
    controller.jumpTo(
      (bottom - position.viewportDimension).clamp(0, position.maxScrollExtent),
    );
  }
}

class SearchPopup extends StatelessWidget {
  const SearchPopup({
    super.key,
    required this.onClose,
    required this.closeLabel,
    required this.placeholder,
    required this.inputLabel,
    required this.onChanged,
    required this.onMove,
    required this.onAccept,
    required this.body,
    this.title,
    this.footer,
    this.inputEnabled = true,
  });

  final VoidCallback onClose;
  final String closeLabel;
  final String placeholder;
  final String inputLabel;
  final ValueChanged<String> onChanged;
  final ValueChanged<int> onMove;
  final VoidCallback onAccept;
  final Widget body;
  final String? title;
  final String? footer;
  final bool inputEnabled;

  @override
  Widget build(BuildContext context) => ConstrainedBox(
    constraints: const BoxConstraints(maxWidth: KrillSizes.palette),
    child: Material(
      color: KrillColors.surfacePopover,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.all(Radius.circular(KrillRadius.sheet)),
        side: BorderSide(color: KrillColors.borderDefault),
      ),
      child: Padding(
        padding: const EdgeInsets.all(KrillSpace.rowX),
        child: Focus(
          canRequestFocus: false,
          onKeyEvent: (_, event) {
            if (event is! KeyDownEvent && event is! KeyRepeatEvent) {
              return KeyEventResult.ignored;
            }
            if (event.logicalKey == LogicalKeyboardKey.escape) {
              onClose();
              return KeyEventResult.handled;
            }
            if (event.logicalKey == LogicalKeyboardKey.arrowDown) {
              onMove(1);
              return KeyEventResult.handled;
            }
            if (event.logicalKey == LogicalKeyboardKey.arrowUp) {
              onMove(-1);
              return KeyEventResult.handled;
            }
            return KeyEventResult.ignored;
          },
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: KrillSpace.rowGap,
            children: [
              if (title case final String heading)
                Row(
                  children: [
                    Expanded(child: Text(heading, style: KrillType.uiTitle)),
                    KrillIconButton(
                      icon: Icons.close,
                      label: closeLabel,
                      onPressed: onClose,
                    ),
                  ],
                ),
              Row(
                spacing: KrillSpace.rowGap,
                children: [
                  Expanded(
                    child: Semantics(
                      label: inputLabel,
                      child: TextField(
                        autofocus: true,
                        enabled: inputEnabled,
                        style: KrillType.uiBody,
                        onChanged: onChanged,
                        onSubmitted: (_) => onAccept(),
                        decoration: InputDecoration(
                          isDense: true,
                          hintText: placeholder,
                          contentPadding: const EdgeInsets.all(KrillSpace.rowX),
                          prefixIcon: const Icon(
                            Icons.search,
                            size: KrillSizes.icon,
                            color: KrillColors.textMuted,
                          ),
                          prefixIconConstraints: const BoxConstraints.tightFor(
                            width: KrillSizes.rowMenu,
                          ),
                        ),
                      ),
                    ),
                  ),
                  if (title == null)
                    KrillIconButton(
                      icon: Icons.close,
                      label: closeLabel,
                      onPressed: onClose,
                    ),
                ],
              ),
              Flexible(child: body),
              if (footer case final String summary)
                Semantics(
                  liveRegion: true,
                  child: Text(summary, style: KrillType.uiMeta),
                ),
            ],
          ),
        ),
      ),
    ),
  );
}

class PopupGroupLabel extends StatelessWidget {
  const PopupGroupLabel(this.title, {super.key, this.leading});

  final String title;
  final Widget? leading;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
    child: Row(
      spacing: KrillSpace.rowGap,
      children: [
        ?leading,
        Expanded(
          child: Text(
            title,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: KrillType.uiMeta,
          ),
        ),
      ],
    ),
  );
}

class PopupResultRow extends StatelessWidget {
  const PopupResultRow({
    super.key,
    required this.title,
    required this.match,
    required this.selected,
    required this.onTap,
    this.onHover,
    this.leading,
    this.detail,
    this.detailColor,
    this.a11yLabel,
  });

  final String title;
  final FuzzyMatch match;
  final bool selected;
  final VoidCallback onTap;
  final VoidCallback? onHover;
  final Widget? leading;
  final String? detail;
  final Color? detailColor;
  final String? a11yLabel;

  @override
  Widget build(BuildContext context) => MouseRegion(
    onEnter: (_) => onHover?.call(),
    child: Semantics(
      selected: selected,
      button: true,
      label: a11yLabel,
      child: Ink(
        decoration: BoxDecoration(
          color: selected ? KrillColors.overlaySelected : Colors.transparent,
          borderRadius: const BorderRadius.all(
            Radius.circular(KrillRadius.row),
          ),
        ),
        child: InkWell(
          onTap: onTap,
          borderRadius: const BorderRadius.all(
            Radius.circular(KrillRadius.row),
          ),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
            child: Row(
              spacing: KrillSpace.rowGap,
              children: [
                ?leading,
                Expanded(
                  child: match.positions.isEmpty
                      ? Text(
                          title,
                          style: KrillType.uiBody,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        )
                      : Text.rich(
                          TextSpan(children: _spans()),
                          style: KrillType.uiBody,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                ),
                if (detail case final String label)
                  Text(
                    label,
                    style: KrillType.uiMeta.copyWith(
                      color: selected ? KrillColors.textPrimary : detailColor,
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    ),
  );

  List<TextSpan> _spans() {
    final highlights = match.positions.toSet();
    return [
      for (final (offset, rune) in title.runes.indexed)
        TextSpan(
          text: String.fromCharCode(rune),
          style: highlights.contains(offset)
              ? const TextStyle(color: KrillColors.accentBase)
              : null,
        ),
    ];
  }
}

class PopupEmpty extends StatelessWidget {
  const PopupEmpty(this.label, {super.key});

  final String label;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.all(KrillSpace.rowX),
    child: Text(label, style: KrillType.uiMeta),
  );
}
