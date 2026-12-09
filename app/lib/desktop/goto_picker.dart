import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../theme/tokens.dart';
import '../widgets/status_mark.dart';
import 'fuzzy.dart';
import 'palette.dart';
import 'sidebar.dart';

class GoToDestination {
  const GoToDestination({
    required this.spaceId,
    required this.space,
    required this.title,
    required this.status,
    required this.onSelect,
    this.agent,
  });

  final String spaceId;
  final String space;
  final String title;
  final AgentStatus status;
  final FutureOr<void> Function() onSelect;
  final String? agent;
}

class GoToPicker extends StatefulWidget {
  const GoToPicker({
    super.key,
    required this.destinations,
    required this.onClose,
    required this.onNewSpace,
    this.onNewTab,
  });

  final List<GoToDestination> destinations;
  final VoidCallback onClose;
  final FutureOr<void> Function() onNewSpace;
  final FutureOr<void> Function()? onNewTab;

  @override
  State<GoToPicker> createState() => _GoToPickerState();
}

class _GoToPickerState extends State<GoToPicker> {
  final _scroll = ScrollController();
  String _query = '';
  bool _showQuiet = false;
  int _current = 0;

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  void _choose(FutureOr<void> Function() action) {
    widget.onClose();
    unawaited(Future<void>.sync(action));
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final groups = _groups();
    final rows = <Object>[];
    final indexOf = <int>[];
    final entries = <GoToDestination>[];
    var quietShown = 0;
    var quietHidden = 0;
    for (final group in groups) {
      if (!_showQuiet &&
          _query.isEmpty &&
          group.first.$1.status == AgentStatus.idle) {
        if (quietShown >= 1) {
          quietHidden++;
          continue;
        }
        quietShown++;
      }
      rows.add(group.first.$1.space);
      for (final (destination, match) in group) {
        indexOf.add(rows.length);
        rows.add((destination, match, entries.length));
        entries.add(destination);
      }
    }
    final current = _current.clamp(0, entries.isEmpty ? 0 : entries.length - 1);
    return SearchPopup(
      title: l10n.d2_goto_title,
      onClose: widget.onClose,
      closeLabel: l10n.common_close,
      placeholder: l10n.d2_goto_placeholder,
      inputLabel: l10n.d2_goto_input_a11y,
      onChanged: (text) {
        setState(() {
          _query = text.trim();
          _current = 0;
        });
        if (_scroll.hasClients) _scroll.jumpTo(0);
      },
      onMove: (step) {
        if (entries.isEmpty) return;
        final next = (current + step).clamp(0, entries.length - 1);
        setState(() => _current = next);
        revealPopupRow(_scroll, indexOf[next]);
      },
      onAccept: () {
        if (entries.isNotEmpty) _choose(entries[current].onSelect);
      },
      body: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (rows.isEmpty && _query.isNotEmpty) PopupEmpty(l10n.d2_goto_empty),
          if (rows.isNotEmpty)
            Flexible(
              child: ConstrainedBox(
                constraints: const BoxConstraints(
                  maxHeight: KrillSizes.paletteVisibleRows * KrillSizes.rowMenu,
                ),
                child: ListView.builder(
                  controller: _scroll,
                  shrinkWrap: true,
                  padding: EdgeInsets.zero,
                  itemCount: rows.length,
                  itemExtent: KrillSizes.rowMenu,
                  itemBuilder: (context, index) {
                    final row = rows[index];
                    if (row is String) {
                      return PopupGroupLabel(row, leading: SpaceGlyph(row));
                    }
                    final (entry, match, position) =
                        row as (GoToDestination, FuzzyMatch, int);
                    final selected = position == current;
                    final status = statusLabel(l10n, entry.status);
                    return PopupResultRow(
                      title: entry.title,
                      match: match,
                      selected: selected,
                      leading: StatusMark(
                        entry.status,
                        compact: true,
                        highlighted: selected,
                      ),
                      a11yLabel: l10n.d2_goto_row_a11y(
                        entry.agent ?? '',
                        entry.title,
                        status,
                      ),
                      detail: status,
                      detailColor: statusColor(entry.status),
                      onTap: () => _choose(entry.onSelect),
                      onHover: () => setState(() => _current = position),
                    );
                  },
                ),
              ),
            ),
          if (widget.onNewTab case final FutureOr<void> Function() newTab)
            _action(Icons.add, l10n.d1_tab_new, () => _choose(newTab)),
          _action(
            Icons.add,
            l10n.d1_spaces_new,
            () => _choose(widget.onNewSpace),
          ),
          if (quietHidden > 0)
            _action(
              Icons.expand_more,
              l10n.d2_goto_quiet_more(quietHidden),
              () => setState(() => _showQuiet = true),
            ),
        ],
      ),
      footer: _query.isEmpty ? null : l10n.d2_live_results(entries.length),
    );
  }

  Widget _action(IconData icon, String label, VoidCallback call) => Align(
    alignment: Alignment.centerLeft,
    child: TextButton.icon(
      onPressed: call,
      icon: Icon(icon, size: KrillSizes.icon),
      label: Text(label),
      style: TextButton.styleFrom(
        minimumSize: const Size(0, KrillSizes.rowMenu),
        padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
        textStyle: KrillType.uiLabel,
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
      ),
    ),
  );

  List<List<(GoToDestination, FuzzyMatch)>> _groups() {
    final spaces = <String, List<(GoToDestination, FuzzyMatch)>>{};
    for (final item in widget.destinations) {
      final title = fuzzyMatch(_query, item.title);
      final related = fuzzyMatch(_query, '${item.space} ${item.agent ?? ''}');
      if (title == null && related == null) continue;
      (spaces[item.spaceId] ??= []).add((
        item,
        title ?? FuzzyMatch(related!.score, const []),
      ));
    }
    for (final group in spaces.values) {
      group.sort(_compare);
    }
    return spaces.values.toList()..sort((a, b) => _compare(a.first, b.first));
  }

  int _compare(
    (GoToDestination, FuzzyMatch) a,
    (GoToDestination, FuzzyMatch) b,
  ) {
    final status = a.$1.status.index.compareTo(b.$1.status.index);
    if (status != 0) return status;
    final score = b.$2.score.compareTo(a.$2.score);
    return score != 0 ? score : a.$1.title.compareTo(b.$1.title);
  }
}
