part of re_editor;

CodeLineEditingValue _valueAfterEdits(
  CodeLines lines,
  List<CodeTextEdit> edits,
  TextLineBreak lineBreak,
  ({int line, int character})? caretAfter,
) {
  var cursorLine = 0;
  var cursorColumn = 0;
  for (final edit in edits) {
    final lastDocLine = lines.lineCount - 1;
    final start = edit.startLine.clamp(0, lastDocLine);
    final end = edit.endLine.clamp(0, lastDocLine);
    if (start > end ||
        (start == end && edit.startCharacter > edit.endCharacter)) {
      throw ArgumentError.value(edit, 'edits', 'Reversed range');
    }
    final first = lines.lineIndex2Index(start).index;
    final last = lines.lineIndex2Index(end).index;
    final startOfFirst = lines.index2lineIndex(first);
    final unfolded = lines
        .sublines(first, last + 1)
        .asString(lineBreak)
        .codeLines;
    final firstText = unfolded[start - startOfFirst].text;
    final lastText = unfolded[end - startOfFirst].text;
    final startColumn = _clampColumn(
      firstText,
      edit.startCharacter,
      edit.startLine > lastDocLine,
    );
    final endColumn = _clampColumn(
      lastText,
      edit.endCharacter,
      edit.endLine > lastDocLine,
    );
    final replacement = edit.text.codeLines;
    final next = lines.sublines(0, first);
    next.addFrom(unfolded, 0, start - startOfFirst);
    if (replacement.length == 1) {
      next.add(
        CodeLine(
          firstText.substring(0, startColumn) +
              replacement.first.text +
              lastText.substring(endColumn),
        ),
      );
      cursorColumn = startColumn + replacement.first.length;
    } else {
      next.add(
        CodeLine(firstText.substring(0, startColumn) + replacement.first.text),
      );
      next.addFrom(replacement, 1, replacement.length - 1);
      next.add(CodeLine(replacement.last.text + lastText.substring(endColumn)));
      cursorColumn = replacement.last.length;
    }
    next.addFrom(unfolded, end + 1 - startOfFirst);
    next.addFrom(lines, last + 1);
    cursorLine = start + replacement.length - 1;
    lines = next;
  }
  final line = (caretAfter?.line ?? cursorLine).clamp(0, lines.lineCount - 1);
  final display = lines.lineIndex2Index(line).index;
  return CodeLineEditingValue(
    codeLines: lines,
    selection: CodeLineSelection.collapsed(
      index: display,
      offset: _clampColumn(
        lines[display].text,
        caretAfter?.character ?? cursorColumn,
        false,
      ),
    ),
  );
}

int _clampColumn(String text, int column, bool endOfDocument) {
  final offset = endOfDocument ? text.length : column.clamp(0, text.length);
  return CodeEditBatch._splitsCharacter(text, offset) ? offset - 1 : offset;
}

/// A replacement expressed in unfolded document lines and UTF-16 columns.
class CodeTextEdit {
  final int startLine, startCharacter, endLine, endCharacter;
  final String text;

  const CodeTextEdit(
    this.startLine,
    this.startCharacter,
    this.endLine,
    this.endCharacter,
    this.text,
  );

  @override
  bool operator ==(Object other) =>
      other is CodeTextEdit &&
      startLine == other.startLine &&
      startCharacter == other.startCharacter &&
      endLine == other.endLine &&
      endCharacter == other.endCharacter &&
      text == other.text;

  @override
  int get hashCode =>
      Object.hash(startLine, startCharacter, endLine, endCharacter, text);
}

/// The replacements from one controller operation, in application order.
class CodeEditBatch {
  final List<CodeTextEdit> edits;

  CodeEditBatch(Iterable<CodeTextEdit> edits)
    : edits = List.unmodifiable(edits);

  static CodeEditBatch? between(
    CodeLines before,
    CodeLines after, {
    TextLineBreak lineBreak = TextLineBreak.lf,
  }) {
    if (identical(before, after)) return null;
    var prefix = 0;
    var docLine = 0;
    final oldLines = before.segments
        .expand((segment) => segment.codeLines)
        .iterator;
    final newLines = after.segments
        .expand((segment) => segment.codeLines)
        .iterator;
    CodeLine? preceding;
    while (oldLines.moveNext() &&
        newLines.moveNext() &&
        oldLines.current == newLines.current) {
      preceding = oldLines.current;
      docLine += preceding.lineCount;
      prefix++;
    }
    var oldEnd = before.length;
    var newEnd = after.length;
    if (prefix == oldEnd && prefix == newEnd) return null;
    if (preceding != null && (prefix == oldEnd || prefix == newEnd)) {
      prefix--;
      docLine -= preceding.lineCount;
    }
    final oldReverse = before.segments.reversed
        .expand((segment) => segment.codeLines.reversed)
        .iterator;
    final newReverse = after.segments.reversed
        .expand((segment) => segment.codeLines.reversed)
        .iterator;
    while (oldEnd > prefix &&
        newEnd > prefix &&
        oldReverse.moveNext() &&
        newReverse.moveNext() &&
        oldReverse.current == newReverse.current) {
      oldEnd--;
      newEnd--;
    }
    // Include a shared suffix line to keep the preceding newline in the edit.
    if (oldEnd < before.length && newEnd < after.length) {
      oldEnd++;
      newEnd++;
    }
    final oldText = before.sublines(prefix, oldEnd).asString(lineBreak);
    final newText = after.sublines(prefix, newEnd).asString(lineBreak);
    if (oldText == newText) return null;
    var start = 0;
    while (start < min(oldText.length, newText.length) &&
        oldText.codeUnitAt(start) == newText.codeUnitAt(start)) {
      start++;
    }
    if (_splitsCharacter(oldText, start) || _splitsCharacter(newText, start)) {
      start--;
    }
    var a = oldText.length;
    var b = newText.length;
    while (a > start &&
        b > start &&
        oldText.codeUnitAt(a - 1) == newText.codeUnitAt(b - 1)) {
      a--;
      b--;
    }
    if (_splitsCharacter(oldText, a) || _splitsCharacter(newText, b)) {
      a++;
      b++;
    }
    final from = _textPosition(oldText, start, lineBreak.value);
    final to = _textPosition(oldText, a, lineBreak.value);
    return CodeEditBatch([
      CodeTextEdit(
        docLine + from.line,
        from.character,
        docLine + to.line,
        to.character,
        newText.substring(start, b),
      ),
    ]);
  }

  static bool _splitsCharacter(String text, int i) {
    if (i <= 0 || i >= text.length) return false;
    final a = text.codeUnitAt(i - 1);
    final b = text.codeUnitAt(i);
    return (a == 13 && b == 10) ||
        (a >= 0xd800 && a <= 0xdbff && b >= 0xdc00 && b <= 0xdfff);
  }

  static ({int line, int character}) _textPosition(
    String text,
    int offset,
    String separator,
  ) {
    var line = 0;
    var last = 0;
    for (
      var next = text.indexOf(separator);
      next != -1 && next + separator.length <= offset;
      next = text.indexOf(separator, last)
    ) {
      last = next + separator.length;
      line++;
    }
    return (line: line, character: offset - last);
  }
}
