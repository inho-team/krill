import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../theme/tokens.dart';
import '../protocol.dart';
import 'gutter.dart';

Map<int, BlameLine> groupBlameLines(List<BlameLine> lines) {
  final grouped = <int, BlameLine>{};
  BlameLine? previous;
  for (final line in lines) {
    if (previous?.commit != line.commit || previous?.line != line.line - 1) {
      grouped[line.line] = line;
    }
    previous = line;
  }
  return grouped;
}

GutterColumn blameColumn(Map<int, BlameLine> groups) => GutterColumn(
  id: 'blame',
  width: KrillSizes.editorBlame,
  build: (context, line) {
    final blame = groups[line];
    if (blame == null) return null;
    final l10n = AppLocalizations.of(context);
    final date = blame.time.toLocal().toIso8601String().split('T').first;
    final summary = blame.uncommitted
        ? l10n.blame_uncommitted
        : '${blame.commit.substring(0, blame.commit.length.clamp(0, 7))} · ${blame.author} · $date';
    return Tooltip(
      message: blame.uncommitted ? l10n.blame_uncommitted : blame.summary,
      child: Text(
        summary,
        overflow: TextOverflow.ellipsis,
        style: KrillType.uiMeta,
      ),
    );
  },
);
