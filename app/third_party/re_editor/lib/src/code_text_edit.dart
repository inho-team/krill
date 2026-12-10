part of re_editor;

CodeLineEditingValue _valueAfterEdits(
  CodeLines lines,
  List<CodeTextEdit> edits,
  TextLineBreak lineBreak,
  ({int line, int character})? caretAfter, {
  CodeLineSelections? selections,
}) {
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
    if (selections != null) {
      final from = CodeLinePosition(index: start, offset: startColumn);
      final mapping = _AppliedEdit(
        from,
        CodeLinePosition(index: end, offset: endColumn),
        from,
        CodeLinePosition(index: cursorLine, offset: cursorColumn),
      );
      selections = _mapDocumentSelections(selections, lines, next, mapping);
    }
    lines = next;
  }
  final line = (caretAfter?.line ?? cursorLine).clamp(0, lines.lineCount - 1);
  final display = lines.lineIndex2Index(line).index;
  final caret = CodeLineSelection.collapsed(
    index: display,
    offset: _clampColumn(
      lines[display].text,
      caretAfter?.character ?? cursorColumn,
      false,
    ),
  );
  if (selections != null && caretAfter != null) {
    selections = CodeLineSelections.normalize(
      [...selections.items]..[selections.primaryIndex] = caret,
      selections.primaryIndex,
    );
  }
  return CodeLineEditingValue(
    codeLines: lines,
    selection: caret,
    selections: selections,
  );
}

CodeLineSelections _mapDocumentSelections(
  CodeLineSelections selections,
  CodeLines before,
  CodeLines after,
  _AppliedEdit? edit,
) {
  final last = after.lineCount - 1;
  final beforeFolded = before.length != before.lineCount;
  final afterFolded = after.length != after.lineCount;
  final edits = edit == null ? const <_AppliedEdit>[] : [edit];
  CodeLinePosition map(CodeLinePosition point) {
    final doc = beforeFolded
        ? point.copyWith(index: before.index2lineIndex(point.index))
        : point;
    final mapped = _mapPosition(doc, edits);
    final line = mapped.index.clamp(0, last);
    final index = afterFolded ? after.lineIndex2Index(line).index : line;
    return mapped.copyWith(
      index: index,
      offset: _clampColumn(after[index].text, mapped.offset, false),
    );
  }

  return CodeLineSelections.normalize([
    for (final selection in selections.items) _remapSelection(selection, map),
  ], selections.primaryIndex);
}

int _clampColumn(String text, int column, bool endOfDocument) {
  final offset = endOfDocument ? text.length : column.clamp(0, text.length);
  return CodeEditBatch._splitsCharacter(text, offset) ? offset - 1 : offset;
}

CodeLineEditingValue _keepSelection(
  CodeLineEditingValue before,
  CodeLineEditingValue after,
) {
  return after.copyWith(
    selections: _mapDocumentSelections(
      before.selections,
      before.codeLines,
      after.codeLines,
      null,
    ),
  );
}

// Translate a remote edit onto a history snapshot. Drop history at an overlap
// where undo could otherwise overwrite the remote edit.
CodeTextEdit? _translateEdit(CodeTextEdit edit, CodeTextEdit delta) {
  final start = (edit.startLine, edit.startCharacter);
  final end = (edit.endLine, edit.endCharacter);
  final deltaStart = (delta.startLine, delta.startCharacter);
  final deltaEnd = (delta.endLine, delta.endCharacter);
  bool before((int, int) a, (int, int) b) =>
      a.$1 < b.$1 || (a.$1 == b.$1 && a.$2 < b.$2);

  if (start == end && start == deltaStart && start == deltaEnd) return null;
  if (end == deltaStart || before(end, deltaStart)) return edit;
  if (before(start, deltaEnd)) return null;

  final replacement = delta.text.codeLines;
  final lineShift = delta.startLine + replacement.length - 1 - delta.endLine;
  final endColumn =
      replacement.last.length +
      (replacement.length == 1 ? delta.startCharacter : 0);
  final columnShift = endColumn - delta.endCharacter;
  return CodeTextEdit(
    edit.startLine + lineShift,
    edit.startCharacter + (edit.startLine == delta.endLine ? columnShift : 0),
    edit.endLine + lineShift,
    edit.endCharacter + (edit.endLine == delta.endLine ? columnShift : 0),
    edit.text,
  );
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
