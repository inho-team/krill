import '../../desktop/fuzzy.dart';
import '../desktop/path_links.dart';

int? scorePath(String query, String relative) {
  final path = relative.replaceAll(r'\', '/');
  final basename = editorBasename(path);
  if (!query.contains('/')) {
    final name = score(query, basename);
    if (name != null) return name * 2;
  }
  final match = fuzzyMatch(query, path);
  if (match == null) return null;
  final chars = path.runes.toList();
  final starts = match.positions
      .where((offset) => offset > 0 && chars[offset - 1] == 47)
      .length;
  return match.score + starts * 36;
}

({String query, int? line, int? column}) parseQuickOpenInput(String input) {
  final clean = input.trim();
  final match = RegExp(r'^(.+?):(\d+)(?::(\d+))?$').firstMatch(clean);
  if (match == null) return (query: clean, line: null, column: null);
  final line = int.tryParse(match[2]!);
  final column = int.tryParse(match[3] ?? '');
  return (
    query: match[1]!,
    line: line == null || line < 1 ? null : line,
    column: column == null || column < 1 ? null : column,
  );
}
