part of re_editor;

enum _CursorOperation {
  deleteSelection,
  backward,
  forward,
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

  void _publishCursorEdits(_MultiEditResult result) {
    _plannedBatch = result.batch.edits.isEmpty ? null : result.batch;
    _plannedInverse = result.inverse.edits.isEmpty ? null : result.inverse;
    try {
      runRevocableOp(
        () => value = result.value.copyWith(composing: TextRange.empty),
      );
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
      case _CursorOperation.wordForward:
        if (column < text.length)
          return _deleteBetween(
            position,
            position.copyWith(offset: _wordEditBoundary(text, column, true)),
          );
        return _deleteLater(lines, position, text);
      case _CursorOperation.forward:
        return _deleteLater(lines, position, text);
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
