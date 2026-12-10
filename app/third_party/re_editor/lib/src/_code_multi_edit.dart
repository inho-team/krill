part of re_editor;

class _CursorEdit {
  const _CursorEdit(this.range, this.text);

  final CodeLineSelection range;
  final String text;
}

class _AppliedEdit {
  const _AppliedEdit(this.start, this.end, this.newStart, this.newEnd);

  final CodeLinePosition start;
  final CodeLinePosition end;
  final CodeLinePosition newStart;
  final CodeLinePosition newEnd;
}

typedef _MultiEditResult = ({
  CodeLineEditingValue value,
  CodeEditBatch batch,
  CodeEditBatch inverse,
});

_MultiEditResult _applyCursorEdits(
  CodeLineEditingValue value,
  List<List<_CursorEdit>> perCursor,
  TextLineBreak lineBreak,
) {
  final ordered = [
    for (var i = 0; i < perCursor.length; i++)
      for (final edit in perCursor[i]) (owner: i, edit: edit),
  ];
  ordered.sort((a, b) {
    final start = _comparePositions(a.edit.range.start, b.edit.range.start);
    return start == 0 ? a.owner.compareTo(b.owner) : start;
  });
  final lines = value.codeLines;
  final writer = _MultiEditWriter(lines);
  final folded = lines.length != lines.lineCount;
  final docLines = <int, int>{};
  int docLine(int index) => folded
      ? docLines.putIfAbsent(index, () => lines.index2lineIndex(index))
      : index;

  final edits = <CodeTextEdit>[];
  final inverse = <CodeTextEdit>[];
  final applied = <_AppliedEdit>[];
  final placements = <int, CodeLineSelection>{};
  for (var i = 0; i < ordered.length; i++) {
    final (owner: owner, edit: edit) = ordered[i];
    final start = edit.range.start;
    var end = edit.range.end;
    if (i + 1 < ordered.length &&
        end.isAfter(ordered[i + 1].edit.range.start)) {
      end = ordered[i + 1].edit.range.start;
    }
    if (_comparePositions(start, end) == 0 && edit.text.isEmpty) continue;
    final parts = edit.text.isMultiline ? edit.text.textLines : [edit.text];
    final placement = writer.replace(start, end, parts);
    applied.add(placement);
    placements[owner] = CodeLineSelection.fromPosition(
      position: placement.newEnd.copyWith(affinity: edit.range.extentAffinity),
    );
    final removed = _rangeText(lines, start, end, lineBreak);
    final inserted = parts.join(lineBreak.value);
    if (removed == inserted) continue;
    final startLine = docLine(start.index);
    final updatedLine = startLine + placement.newStart.index - start.index;
    edits.add(
      CodeTextEdit(
        startLine,
        start.offset,
        docLine(end.index),
        end.offset,
        inserted,
      ),
    );
    inverse.add(
      CodeTextEdit(
        updatedLine,
        placement.newStart.offset,
        updatedLine + parts.length - 1,
        placement.newEnd.offset,
        removed,
      ),
    );
  }
  final current = value.selections;
  final items = current.items;
  final mapped = CodeLineSelections.normalize([
    for (var i = 0; i < items.length; i++)
      placements[i] ??
          _remapSelection(
            items[i],
            (position) => _mapPosition(position, applied),
          ),
  ], current.primaryIndex);
  return (
    value: value.copyWith(
      codeLines: edits.isEmpty ? lines : writer.finish(),
      selections: mapped,
    ),
    batch: CodeEditBatch(edits.reversed),
    inverse: CodeEditBatch(inverse.reversed),
  );
}

class _MultiEditWriter {
  _MultiEditWriter(this.source);

  final CodeLines source;
  final CodeLines _output = CodeLines.empty();
  var _line = 0;
  var _column = 0;
  var _written = 0;
  String? _partial;

  _AppliedEdit replace(
    CodeLinePosition start,
    CodeLinePosition end,
    List<String> parts,
  ) {
    if (start.index != _line) {
      _flushPartialLine();
      if (_line < start.index) {
        _output.addFrom(source, _line, start.index);
        _written += start.index - _line;
      }
      _line = start.index;
    }
    final prefix =
        (_partial ?? '') + source[_line].substring(_column, start.offset);
    final newStart = CodeLinePosition(index: _written, offset: prefix.length);
    if (parts.length == 1) {
      _partial = prefix + parts.first;
    } else {
      _output.add(CodeLine(prefix + parts.first));
      for (var i = 1; i < parts.length - 1; i++) {
        _output.add(CodeLine(parts[i]));
      }
      _written += parts.length - 1;
      _partial = parts.last;
    }
    _line = end.index;
    _column = end.offset;
    return _AppliedEdit(
      start,
      end,
      newStart,
      CodeLinePosition(index: _written, offset: _partial!.length),
    );
  }

  void _flushPartialLine() {
    final partial = _partial;
    if (partial == null) return;
    _output.add(CodeLine(partial + source[_line].substring(_column)));
    _partial = null;
    _line++;
    _column = 0;
    _written++;
  }

  CodeLines finish() {
    _flushPartialLine();
    _output.addFrom(source, _line);
    return _output;
  }
}

String _rangeText(
  CodeLines lines,
  CodeLinePosition start,
  CodeLinePosition end,
  TextLineBreak lineBreak,
) {
  if (start.index == end.index)
    return lines[start.index].substring(start.offset, end.offset);
  final text = StringBuffer(
    lines[start.index].asString(start.offset, lineBreak),
  );
  for (var i = start.index + 1; i < end.index; i++) {
    text.write(lineBreak.value);
    text.write(lines[i].asString(0, lineBreak));
  }
  text.write(lineBreak.value);
  text.write(lines[end.index].substring(0, end.offset));
  return text.toString();
}

CodeLineSelection _remapSelection(
  CodeLineSelection selection,
  CodeLinePosition Function(CodeLinePosition) map,
) => _selectionBetween(map(selection.base), map(selection.extent));

CodeLinePosition _mapPosition(
  CodeLinePosition point,
  List<_AppliedEdit> edits,
) {
  var lo = 0;
  var hi = edits.length;
  while (lo < hi) {
    final mid = (lo + hi) ~/ 2;
    if (edits[mid].start.isAfter(point)) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }
  if (lo == 0) return point;
  final edit = edits[lo - 1];
  if (!point.isAfter(edit.end))
    return edit.newEnd.copyWith(affinity: point.affinity);
  return point.copyWith(
    index: point.index + edit.newEnd.index - edit.end.index,
    offset: point.index == edit.end.index
        ? point.offset + edit.newEnd.offset - edit.end.offset
        : point.offset,
  );
}

CodeLineEditingValue _expandFoldsForRanges(
  CodeLineEditingValue value,
  List<CodeLineSelection> ranges, {
  int margin = 1,
}) {
  final lines = value.codeLines;
  if (lines.length == lines.lineCount || ranges.isEmpty) return value;
  final sorted = [...ranges]
    ..sort((a, b) => a.startIndex.compareTo(b.startIndex));
  CodeLines? expanded;
  var index = 0;
  var range = 0;
  var copied = 0;
  for (final segment in lines.segments) {
    for (final line in segment.codeLines) {
      if (line.chunkParent) {
        while (range < sorted.length &&
            sorted[range].endIndex + margin < index) {
          range++;
        }
        if (range == sorted.length) break;
        if (sorted[range].startIndex - margin <= index) {
          expanded ??= CodeLines.empty();
          expanded.addFrom(lines, copied, index);
          for (final text in line.flat()) {
            expanded.add(CodeLine(text));
          }
          copied = index + 1;
        }
      }
      index++;
    }
    if (range == sorted.length) break;
  }
  if (expanded == null) return value;
  expanded.addFrom(lines, copied);
  final result = expanded;
  final selections = value.selections;
  return value.copyWith(
    codeLines: result,
    selections: CodeLineSelections.normalize([
      for (final selection in selections.items)
        _remapSelection(
          selection,
          (point) => _positionInExpandedLines(point, lines, result),
        ),
    ], selections.primaryIndex),
  );
}

CodeLinePosition _positionInExpandedLines(
  CodeLinePosition point,
  CodeLines before,
  CodeLines after,
) => point.copyWith(
  index: after.lineIndex2Index(before.index2lineIndex(point.index)).index,
);
