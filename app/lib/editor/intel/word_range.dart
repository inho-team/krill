import '../protocol.dart';
import 'intel_document.dart';

final _identifier = RegExp(r'[\p{L}\p{N}\p{M}_$]+', unicode: true);

bool isIdentifier(String text) =>
    _identifier.matchAsPrefix(text)?.end == text.length;

DocRange wordAt(IntelDocument doc, Pos position) {
  final text = doc.lineText(position.line);
  final column = utf16Column(text, position.character);
  for (final match in _identifier.allMatches(text)) {
    if (match.start > column) break;
    if (match.end >= column) {
      return DocRange(
        Pos(position.line, match.start),
        Pos(position.line, match.end),
      );
    }
  }
  final at = Pos(position.line, column);
  return DocRange(at, at);
}

int comparePositions(Pos a, Pos b) {
  final line = a.line.compareTo(b.line);
  return line == 0 ? a.character.compareTo(b.character) : line;
}

bool containsPosition(DocRange range, Pos at) =>
    comparePositions(range.start, at) <= 0 &&
    comparePositions(at, range.end) <= 0;

Pos afterText(Pos start, String text) {
  final end = text.lastIndexOf('\n');
  if (end < 0) return Pos(start.line, start.character + text.length);
  return Pos(start.line + '\n'.allMatches(text).length, text.length - end - 1);
}
