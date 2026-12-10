part of re_editor;

extension _MultiCursorInput on _CodeLineEditingControllerImpl {
  void _editMultiInput(TextEditingValue input) {
    final composing = input.composing.isValid && !input.composing.isCollapsed;
    final beforeComposition = _imeComposeBase;
    final before = beforeComposition ?? value;
    final working = _expandFoldsForRanges(before, before.selections.items);
    final current = working.selections;
    final primary = current.primary;
    final source = working.codeLines[primary.baseIndex].text;
    if (!composing && beforeComposition == null && input.text == source) {
      if (input.selection.isValid) {
        final selection = CodeLineSelection.fromTextSelection(
          index: primary.baseIndex,
          selection: input.selection,
        );
        setSelections(
          [...current.items]..[current.primaryIndex] = selection,
          primaryIndex: current.primaryIndex,
        );
      }
      return;
    }
    final change = _inputReplacement(source, primary, input);
    final items = current.items;
    final result = _applyCursorEdits(working, [
      for (var i = 0; i < items.length; i++)
        if (i == current.primaryIndex)
          [_inputCursorEdit(working.codeLines, items[i], change, extend: true)]
        else if (!composing &&
            (beforeComposition == null || change.text.isNotEmpty))
          [
            _inputCursorEdit(
              working.codeLines,
              items[i],
              change,
              extend: beforeComposition == null && items[i].isCollapsed,
            ),
          ]
        else
          [],
    ], lineBreak);

    if (composing) {
      _imeComposeBase = before;
      final caret = result.value.selection;
      final bias = caret.extentOffset - input.selection.extentOffset;
      final limit = result.value.codeLines[caret.extentIndex].length;
      final range = TextRange(
        start: (input.composing.start + bias).clamp(0, limit),
        end: (input.composing.end + bias).clamp(0, limit),
      );
      _publishCursorEdits(result, composing: range, newRecord: false);
      return;
    }
    _imeComposeBase = null;
    final newRecord = _preEditLineIndex != primary.extentIndex;
    if (result.batch.edits.isNotEmpty) _preEditLineIndex = primary.extentIndex;
    _publishCursorEdits(result, newRecord: newRecord);
  }

  void _commitMarkedText() {
    _editMultiInput(
      TextEditingValue(
        text: baseLine.text,
        selection: TextSelection(
          baseOffset: selection.baseOffset,
          extentOffset: selection.extentOffset,
        ),
      ),
    );
  }
}

typedef _InputReplacement = ({int before, int after, String text, int caret});

_InputReplacement _inputReplacement(
  String oldText,
  CodeLineSelection primary,
  TextEditingValue input,
) {
  final forward = primary.baseIndex < primary.extentIndex;
  final start = primary.isSameLine
      ? primary.startOffset
      : forward
      ? primary.baseOffset
      : 0;
  final end = primary.isSameLine
      ? primary.endOffset
      : forward
      ? oldText.length
      : primary.baseOffset;
  final newText = input.text;
  var prefix = 0;
  while (prefix < min(start, newText.length) &&
      oldText.codeUnitAt(prefix) == newText.codeUnitAt(prefix)) {
    prefix++;
  }
  prefix = min(
    _clampColumn(oldText, prefix, false),
    _clampColumn(newText, prefix, false),
  );
  var oldEnd = oldText.length;
  var newEnd = newText.length;
  while (oldEnd > end &&
      newEnd > prefix &&
      oldText.codeUnitAt(oldEnd - 1) == newText.codeUnitAt(newEnd - 1)) {
    oldEnd--;
    newEnd--;
  }
  if (CodeEditBatch._splitsCharacter(oldText, oldEnd) ||
      CodeEditBatch._splitsCharacter(newText, newEnd)) {
    oldEnd++;
    newEnd++;
  }
  return (
    before: start - prefix,
    after: oldEnd - end,
    text: newText.substring(prefix, newEnd),
    caret: input.selection.extentOffset - prefix,
  );
}

_CursorEdit _inputCursorEdit(
  CodeLines lines,
  CodeLineSelection selection,
  _InputReplacement change, {
  required bool extend,
}) {
  final range = extend
      ? _selectionBetween(
          selection.start.copyWith(
            offset: _clampColumn(
              lines[selection.startIndex].text,
              selection.startOffset - change.before,
              false,
            ),
          ),
          selection.end.copyWith(
            offset: _clampColumn(
              lines[selection.endIndex].text,
              selection.endOffset + change.after,
              false,
            ),
          ),
        )
      : selection;
  return _CursorEdit(range, change.text, caret: change.caret);
}
