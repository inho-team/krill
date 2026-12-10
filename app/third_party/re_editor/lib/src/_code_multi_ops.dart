part of re_editor;

enum _CursorOperation {
  deleteSelection,
  backward,
  forward,
  lineBackward,
  lineForward,
  wordBackward,
  wordForward,
  transpose,
}

extension _MultiCursorOperations on _CodeLineEditingControllerImpl {
  void _replaceAtSelections(String replacement, CodeLineSelection? range) {
    final original = value;
    final ranges = range == null ? selections.items : [range];
    if (replacement.isEmpty &&
        ranges.every((selection) => selection.isCollapsed))
      return;
    final working = _expandFoldsForRanges(original, ranges);
    final current = working.selections;
    final explicit = range == null || identical(working, original)
        ? range
        : _remapSelection(
            range,
            (point) => _positionInExpandedLines(
              point,
              original.codeLines,
              working.codeLines,
            ),
          );
    _publishCursorEdits(
      _applyCursorEdits(working, [
        for (var i = 0; i < current.items.length; i++)
          if (explicit == null || i == current.primaryIndex)
            [_CursorEdit(explicit ?? current.items[i], replacement)]
          else
            [],
      ], lineBreak),
    );
  }

  void _applyCursorOperation(_CursorOperation operation) {
    if (operation == _CursorOperation.deleteSelection &&
        selections.items.every((selection) => selection.isCollapsed))
      return;
    final working = _expandFoldsForRanges(value, selections.items);
    _publishCursorEdits(
      _applyCursorEdits(working, [
        for (final selection in working.selections.items)
          [
            if (_characterEdit(working.codeLines, selection, operation)
                case final edit?)
              edit,
          ],
      ], lineBreak),
    );
  }

  void _publishCursorEdits(
    _MultiEditResult result, {
    TextRange composing = TextRange.empty,
    bool newRecord = true,
  }) {
    _plannedBatch = composing.isCollapsed ? result.batch : CodeEditBatch([]);
    _plannedInverse = result.inverse.edits.isEmpty ? null : result.inverse;
    try {
      final next = result.value.copyWith(composing: composing);
      if (newRecord) {
        runRevocableOp(() => value = next);
      } else {
        value = next;
      }
    } finally {
      _plannedBatch = null;
      _plannedInverse = null;
    }
    makeCursorCenterIfInvisible();
  }

  _CursorEdit? _characterEdit(
    CodeLines lines,
    CodeLineSelection selection,
    _CursorOperation operation,
  ) {
    if (!selection.isCollapsed) {
      return operation == _CursorOperation.transpose
          ? null
          : _CursorEdit(selection, '');
    }
    final position = selection.extent;
    final text = lines[position.index].text;
    final column = position.offset;
    switch (operation) {
      case _CursorOperation.deleteSelection:
        return null;
      case _CursorOperation.transpose:
        return _transposeAt(lines, position, text);
      case _CursorOperation.wordBackward:
        if (column > 0)
          return _deleteBetween(
            position.copyWith(offset: _wordEditBoundary(text, column, false)),
            position,
          );
        return _deleteEarlier(lines, position, text);
      case _CursorOperation.backward:
        return _deleteEarlier(lines, position, text);
      case _CursorOperation.lineBackward:
        return column == 0
            ? _deleteEarlier(lines, position, text)
            : _deleteBetween(position.copyWith(offset: 0), position);
      case _CursorOperation.wordForward:
        if (column < text.length)
          return _deleteBetween(
            position,
            position.copyWith(offset: _wordEditBoundary(text, column, true)),
          );
        return _deleteLater(lines, position, text);
      case _CursorOperation.forward:
        return _deleteLater(lines, position, text);
      case _CursorOperation.lineForward:
        return column == text.length
            ? _deleteLater(lines, position, text)
            : _deleteBetween(position, position.copyWith(offset: text.length));
    }
  }

  _CursorEdit? _deleteEarlier(
    CodeLines lines,
    CodeLinePosition position,
    String text,
  ) {
    final column = position.offset;
    if (column == 0) {
      if (position.index == 0) return null;
      final previous = position.index - 1;
      return _deleteBetween(
        CodeLinePosition(index: previous, offset: lines[previous].length),
        position,
      );
    }
    if (_isWrapedByClosureSymbol(text, column)) {
      return _deleteBetween(
        position.copyWith(offset: column - 1),
        position.copyWith(offset: column + 1),
      );
    }
    final prefix = text.substring(0, column);
    final length = _isMultipleIndent(prefix)
        ? indent.length
        : prefix.characters.last.length;
    return _deleteBetween(position.copyWith(offset: column - length), position);
  }

  _CursorEdit? _deleteLater(
    CodeLines lines,
    CodeLinePosition position,
    String text,
  ) {
    final column = position.offset;
    if (column == text.length) {
      if (position.index == lines.length - 1) return null;
      return _deleteBetween(
        position,
        CodeLinePosition(index: position.index + 1, offset: 0),
      );
    }
    final suffix = text.substring(column);
    final spaces = _prefixWhitespaceCount(suffix);
    final length = spaces > 0 && spaces % indent.length == 0
        ? indent.length
        : suffix.characters.first.length;
    return _deleteBetween(position, position.copyWith(offset: column + length));
  }

  int _wordEditBoundary(String text, int offset, bool forward) {
    if (forward) {
      while (offset < text.length &&
          text.codeUnitAt(offset) == _kUnitCodeWhitespace) {
        offset++;
      }
      if (offset == text.length) return offset;
      final alphanumeric = _isAlphanumeric(text.codeUnitAt(offset));
      do {
        offset++;
      } while (offset < text.length &&
          _isAlphanumeric(text.codeUnitAt(offset)) == alphanumeric);
      return offset;
    }
    offset--;
    while (offset > 0 && text.codeUnitAt(offset) == _kUnitCodeWhitespace) {
      offset--;
    }
    final alphanumeric = _isAlphanumeric(text.codeUnitAt(offset));
    while (offset > 1 &&
        _isAlphanumeric(text.codeUnitAt(offset - 1)) == alphanumeric) {
      offset--;
    }
    return offset <= 1 ? 0 : offset;
  }

  _CursorEdit? _transposeAt(CodeLines lines, CodeLinePosition at, String text) {
    final column = at.offset;
    if (column == 0 || column == text.length && text.characters.length == 1) {
      if (at.index == 0) return null;
      final previous = lines[at.index - 1].text;
      final previousEnd = CodeLinePosition(
        index: at.index - 1,
        offset: previous.length,
      );
      if (text.isEmpty) {
        if (previous.isEmpty) return null;
        final last = previous.characters.last;
        return _CursorEdit(
          _selectionBetween(
            previousEnd.copyWith(offset: previous.length - last.length),
            at,
          ),
          '\n$last',
        );
      }
      final first = text.characters.first;
      return _CursorEdit(
        _selectionBetween(previousEnd, at.copyWith(offset: first.length)),
        '$first\n',
      );
    }
    final before = text.substring(0, column).characters;
    if (column == text.length) {
      final left = before.skipLast(1).last;
      final right = before.last;
      return _CursorEdit(
        _selectionBetween(
          at.copyWith(offset: column - left.length - right.length),
          at,
        ),
        right + left,
      );
    }
    final left = before.last;
    final right = text.substring(column).characters.first;
    return _CursorEdit(
      _selectionBetween(
        at.copyWith(offset: column - left.length),
        at.copyWith(offset: column + right.length),
      ),
      right + left,
    );
  }
}

_CursorEdit _deleteBetween(CodeLinePosition start, CodeLinePosition end) =>
    _CursorEdit(_selectionBetween(start, end), '');

class _LineBlock {
  _LineBlock(this.first, this.last, int owner) : owners = [owner];

  final int first;
  int last;
  final List<int> owners;
  int get length => last - first + 1;
}

List<_LineBlock> _lineBlocks(
  List<CodeLineSelection> selections, {
  bool caretsOnly = false,
}) {
  final blocks = <_LineBlock>[];
  for (var i = 0; i < selections.length; i++) {
    final selection = selections[i];
    if (caretsOnly && !selection.isCollapsed) continue;
    final first = selection.startIndex;
    final last =
        selection.endIndex -
        (selection.endIndex > first && selection.endOffset == 0 ? 1 : 0);
    if (blocks.isEmpty || first > blocks.last.last + 1) {
      blocks.add(_LineBlock(first, last, i));
    } else {
      final block = blocks.last;
      block.last = max(block.last, last);
      block.owners.add(i);
    }
  }
  return blocks;
}

extension _MultiLineOperations on _CodeLineEditingControllerImpl {
  CodeLineEditingValue get _lineEditValue =>
      _expandFoldsForRanges(value, selections.items);

  void _newLineAtSelections() {
    final working = _lineEditValue;
    final lines = working.codeLines;
    _publishCursorEdits(
      _applyCursorEdits(working, [
        for (final selection in working.selections.items)
          [_newLineEdit(lines, selection)],
      ], lineBreak),
    );
  }

  _CursorEdit _newLineEdit(CodeLines lines, CodeLineSelection selection) {
    final before = lines[selection.startIndex].substring(
      0,
      selection.startOffset,
    );
    final after = lines[selection.endIndex].substring(selection.endOffset);
    final align = RegExp(r'^[ \t]*').stringMatch(before)!;
    final left = before.trimRight();
    final right = after.trimLeft();
    if (left.isEmpty ||
        right.isEmpty ||
        !_kClosures.contains(left[left.length - 1] + right[0])) {
      return _CursorEdit(selection, '\n$align');
    }
    return _CursorEdit(
      selection,
      '\n$align$indent\n$align',
      caret: 1 + align.length + indent.length,
    );
  }

  void _indentAtSelections({required bool outdent}) {
    final working = _lineEditValue;
    final lines = working.codeLines;
    final items = working.selections.items;
    final inline =
        !outdent &&
        items.every(
          (selection) =>
              selection.isSameLine &&
              (selection.isCollapsed ||
                  selection.startOffset != 0 ||
                  selection.endOffset != lines[selection.endIndex].length),
        );
    if (inline) {
      _publishCursorEdits(
        _applyCursorEdits(working, [
          for (final selection in items)
            [
              _CursorEdit(
                selection,
                options.useTabs
                    ? indent
                    : ' ' *
                          (indent.length -
                              selection.startOffset % indent.length),
              ),
            ],
        ], lineBreak),
      );
      return;
    }
    final edits = <(int, _CursorEdit)>[];
    for (final block in _lineBlocks(items)) {
      for (var line = block.first; line <= block.last; line++) {
        final length = !outdent
            ? 0
            : options.useTabs && lines[line].text.startsWith('\t')
            ? 1
            : min(indent.length, lines[line].text.indentLength);
        edits.add((
          block.owners.first,
          _CursorEdit(
            _lineRange(line, 0, line, length),
            outdent ? '' : indent,
            keepSelection: true,
          ),
        ));
      }
    }
    _publishCursorEdits(_applyOwnedCursorEdits(working, edits, lineBreak));
  }

  void _moveLineBlocks({required bool down}) {
    final working = _lineEditValue;
    final lines = working.codeLines;
    final blocks = _lineBlocks(working.selections.items);
    if (down ? blocks.last.last == lines.length - 1 : blocks.first.first == 0)
      return;
    final edits = <(int, _CursorEdit)>[];
    for (final block in blocks) {
      final first = down ? block.first : block.first - 1;
      final last = down ? block.last + 1 : block.last;
      final neighbor = lines[down ? last : first].text;
      final text = lines
          .sublines(block.first, block.last + 1)
          .asString(lineBreak);
      final replacement = down ? '$neighbor\n$text' : '$text\n$neighbor';
      edits.add((
        block.owners.first,
        _CursorEdit(
          _lineRange(first, 0, last, lines[last].length),
          replacement,
        ),
      ));
    }
    final result = _applyOwnedCursorEdits(working, edits, lineBreak);
    _publishWithBlockCarets(result, working, [
      for (final selection in working.selections.items)
        _shiftSelectionLines(selection, down ? 1 : -1, result.value.codeLines),
    ]);
  }

  void _duplicateLineBlocks({required bool down}) {
    final working = _lineEditValue;
    final lines = working.codeLines;
    final items = working.selections.items;
    final edits = <(int, _CursorEdit)>[];
    final shifts = List<int>.filled(items.length, 0);
    var added = 0;
    for (final block in _lineBlocks(items)) {
      final text =
          '\n${lines.sublines(block.first, block.last + 1).asString(lineBreak)}';
      final end = CodeLineSelection.collapsed(
        index: block.last,
        offset: lines[block.last].length,
      );
      edits.add((block.owners.first, _CursorEdit(end, text)));
      for (final owner in block.owners) {
        shifts[owner] = added + (down ? block.length : 0);
      }
      added += block.length;
    }
    final result = _applyOwnedCursorEdits(working, edits, lineBreak);
    _publishWithBlockCarets(result, working, [
      for (var i = 0; i < items.length; i++)
        _shiftSelectionLines(items[i], shifts[i], result.value.codeLines),
    ]);
  }

  void _deleteLineBlocks(bool keepExtentOffset) {
    final working = _lineEditValue;
    final items = working.selections.items;
    final blocks = _lineBlocks(items);
    final edits = _lineDeletionEdits(working.codeLines, blocks);
    final result = _applyOwnedCursorEdits(working, edits, lineBreak);
    final lines = result.value.codeLines;
    final carets = [...items];
    var removed = 0;
    for (final block in blocks) {
      final target = min(block.first - removed, lines.length - 1);
      for (final owner in block.owners) {
        carets[owner] = CodeLineSelection.collapsed(
          index: target,
          offset: keepExtentOffset
              ? min(items[owner].extentOffset, lines[target].length)
              : 0,
        );
      }
      removed += block.length;
    }
    _publishWithBlockCarets(result, working, carets);
  }

  void _toggleLineBlockComments(CodeCommentFormatter formatter, bool single) {
    final working = _lineEditValue;
    final lines = working.codeLines;
    final items = working.selections.items;
    final edits = <(int, _CursorEdit)>[];
    final mapped = [...items];
    var shift = 0;
    for (final block in _lineBlocks(items)) {
      final original = lines.sublines(block.first, block.last + 1);
      final scratch = CodeLineEditingValue(
        codeLines: original,
        selection: _lineRange(0, 0, original.length - 1, original.last.length),
      );
      final updated = formatter.format(scratch, indent, single).codeLines;
      edits.add((
        block.owners.first,
        _CursorEdit(
          _lineRange(block.first, 0, block.last, lines[block.last].length),
          updated.asString(lineBreak),
        ),
      ));
      for (final owner in block.owners) {
        mapped[owner] = _remapSelection(
          items[owner],
          (point) => _positionAfterComment(
            point,
            block.first,
            shift,
            original,
            updated,
          ),
        );
      }
      shift += updated.length - original.length;
    }
    _publishWithBlockCarets(
      _applyOwnedCursorEdits(working, edits, lineBreak),
      working,
      mapped,
    );
  }

  void _publishWithBlockCarets(
    _MultiEditResult result,
    CodeLineEditingValue working,
    List<CodeLineSelection> items,
  ) {
    _publishCursorEdits((
      value: result.value.copyWith(
        selections: CodeLineSelections.normalize(
          items,
          working.selections.primaryIndex,
        ),
      ),
      batch: result.batch,
      inverse: result.inverse,
    ));
  }
}

List<(int, _CursorEdit)> _lineDeletionEdits(
  CodeLines lines,
  List<_LineBlock> blocks,
) {
  final edits = <(int, _CursorEdit)>[];
  for (final block in blocks) {
    final length = lines.length;
    final CodeLineSelection range;
    if (block.last < length - 1) {
      range = _lineRange(block.first, 0, block.last + 1, 0);
    } else if (block.first > 0) {
      range = _lineRange(
        block.first - 1,
        lines[block.first - 1].length,
        block.last,
        lines.last.length,
      );
    } else {
      range = _lineRange(0, 0, block.last, lines.last.length);
    }
    edits.add((block.owners.first, _CursorEdit(range, '')));
  }
  return edits;
}

_MultiEditResult _applyOwnedCursorEdits(
  CodeLineEditingValue value,
  List<(int, _CursorEdit)> edits,
  TextLineBreak lineBreak, {
  _SelectionAfterEdit? adjustSelection,
}) {
  final perCursor = List.generate(
    value.selections.items.length,
    (_) => <_CursorEdit>[],
  );
  for (final (owner, edit) in edits) {
    perCursor[owner].add(edit);
  }
  return _applyCursorEdits(
    value,
    perCursor,
    lineBreak,
    adjustSelection: adjustSelection,
  );
}

CodeLineSelection _lineRange(
  int line,
  int column,
  int endLine,
  int endColumn,
) => _selectionBetween(
  CodeLinePosition(index: line, offset: column),
  CodeLinePosition(index: endLine, offset: endColumn),
);

CodeLineSelection _shiftSelectionLines(
  CodeLineSelection selection,
  int shift,
  CodeLines lines,
) => _remapSelection(selection, (point) {
  final index = point.index + shift;
  return index < lines.length
      ? point.copyWith(index: index)
      : point.copyWith(index: lines.length - 1, offset: lines.last.length);
});

CodeLinePosition _positionAfterComment(
  CodeLinePosition point,
  int first,
  int shift,
  CodeLines before,
  CodeLines after,
) {
  final offset = point.index - first;
  if (offset >= before.length)
    return point.copyWith(
      index: point.index + shift + after.length - before.length,
    );
  final line = min(offset, after.length - 1);
  final original = before[offset].text;
  final updated = after[line].text;
  var prefix = 0;
  while (prefix < min(original.length, updated.length) &&
      original.codeUnitAt(prefix) == updated.codeUnitAt(prefix)) {
    prefix++;
  }
  final column = point.offset <= prefix
      ? point.offset
      : (point.offset + updated.length - original.length).clamp(
          prefix,
          updated.length,
        );
  return point.copyWith(index: first + shift + line, offset: column);
}

extension _MultiClipboardOperations on _CodeLineEditingControllerImpl {
  Future<void> _copySelections() {
    final texts = [
      for (final selection in selections.items)
        selection.isCollapsed
            ? codeLines[selection.extentIndex].text
            : _rangeText(codeLines, selection.start, selection.end, lineBreak),
    ];
    return Clipboard.setData(ClipboardData(text: texts.join(lineBreak.value)));
  }

  void _cutSelections() {
    unawaited(_copySelections());
    final working = _lineEditValue;
    final items = working.selections.items;
    final cuts = [
      ..._lineDeletionEdits(
        working.codeLines,
        _lineBlocks(items, caretsOnly: true),
      ),
      for (var i = 0; i < items.length; i++)
        if (!items[i].isCollapsed) (i, _CursorEdit(items[i], '')),
    ]..sort((a, b) => _comparePositions(a.$2.range.start, b.$2.range.start));
    final merged = <(int, _CursorEdit)>[];
    for (final cut in cuts) {
      if (merged.isEmpty ||
          cut.$2.range.start.isAfter(merged.last.$2.range.end)) {
        merged.add(cut);
      } else {
        final (owner, previous) = merged.removeLast();
        final end = cut.$2.range.end.isAfter(previous.range.end)
            ? cut.$2.range.end
            : previous.range.end;
        merged.add((owner, _deleteBetween(previous.range.start, end)));
      }
    }
    _publishCursorEdits(
      _applyOwnedCursorEdits(
        working,
        merged,
        lineBreak,
        adjustSelection: (original, mapped, lines) {
          if (!original.isCollapsed) return mapped;
          final line = mapped.extentIndex;
          return CodeLineSelection.collapsed(
            index: line,
            offset: min(original.extentOffset, lines[line].length),
          );
        },
      ),
    );
  }

  void _pasteAtSelections(String text) {
    final working = _lineEditValue;
    final chunks = text.textLines;
    final wholeText = chunks.join(lineBreak.value);
    if (chunks.last.isEmpty && chunks.length > 1) chunks.removeLast();
    final items = working.selections.items;
    final distribute = chunks.length == items.length;
    _publishCursorEdits(
      _applyCursorEdits(working, [
        for (var i = 0; i < items.length; i++)
          [_CursorEdit(items[i], distribute ? chunks[i] : wholeText)],
      ], lineBreak),
    );
  }
}
