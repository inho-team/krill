part of re_editor;

typedef _Occurrence = ({int start, int end, bool reversed});

extension _OccurrenceOperations on _CodeLineEditingControllerImpl {
  bool _addNextOccurrence() {
    if (isComposing) return false;
    final current = selections;
    final items = current.items;
    if (items.every((selection) => selection.isCollapsed)) {
      final words = items.map(_wordAt).toList(growable: false);
      if (listEquals(items, words)) return false;
      setSelections(words, primaryIndex: current.primaryIndex);
      makeCursorCenterIfInvisible();
      return true;
    }
    if (items.length >= kCodeMaxSelections || current.primary.isCollapsed)
      return false;
    final source = _OccurrenceText(codeLines, lineBreak);
    final ranges = items.map(source.occurrenceOf).toList();
    final primary = ranges[current.primaryIndex];
    final word = source.text.substring(primary.start, primary.end);
    final match =
        _nextUnselected(
          source.text,
          word,
          ranges,
          primary.end,
          source.text.length,
        ) ??
        _nextUnselected(source.text, word, ranges, 0, primary.end);
    if (match == null) return false;
    _setOccurrenceRanges(source, [...ranges, match], ranges.length);
    return true;
  }

  int _selectAllOccurrences() {
    if (isComposing) return 0;
    final wordSelection = selection.isCollapsed
        ? _wordAt(selection)
        : selection;
    if (wordSelection.isCollapsed) return 0;
    final source = _OccurrenceText(codeLines, lineBreak);
    final primary = source.occurrenceOf(wordSelection);
    final needle = source.text.substring(primary.start, primary.end);
    final ranges = [primary];
    var from = 0;
    while (ranges.length < kCodeMaxSelections) {
      final start = source.text.indexOf(needle, from);
      if (start < 0) break;
      final end = start + needle.length;
      if (start < primary.end && end > primary.start) {
        from = primary.end;
        continue;
      }
      ranges.add((start: start, end: end, reversed: false));
      from = end;
    }
    _setOccurrenceRanges(source, ranges, 0);
    return selections.items.length;
  }

  CodeLineSelection _wordAt(CodeLineSelection caret) {
    final line = codeLines[caret.extentIndex].text;
    if (line.isEmpty) return caret;
    final builder = ui.ParagraphBuilder(ui.ParagraphStyle())..addText(line);
    final paragraph = builder.build()
      ..layout(const ui.ParagraphConstraints(width: double.infinity));
    try {
      final position = TextPosition(
        offset: min(caret.extentOffset, line.length - 1),
      );
      final word = paragraph.getWordBoundary(position);
      return word.isValid
          ? _lineRange(
              caret.extentIndex,
              word.start,
              caret.extentIndex,
              word.end,
            )
          : caret;
    } finally {
      paragraph.dispose();
    }
  }

  void _setOccurrenceRanges(
    _OccurrenceText source,
    List<_Occurrence> ranges,
    int primaryIndex,
  ) {
    final document = [
      for (final match in ranges)
        _selectionBetween(
          source.positionAt(match.start),
          source.positionAt(match.end),
          reversed: match.reversed,
        ),
    ];
    var next = value;
    var display = document;
    if (source.folded) {
      display = [
        for (final range in document)
          _remapSelection(
            range,
            (point) => point.copyWith(
              index: codeLines.lineIndex2Index(point.index).index,
            ),
          ),
      ];
      next = _expandFoldsForRanges(value, display, margin: 0);
      final expanded = next.codeLines;
      if (expanded.length != expanded.lineCount) {
        display = [
          for (final range in document)
            _remapSelection(
              range,
              (point) => point.copyWith(
                index: expanded.lineIndex2Index(point.index).index,
              ),
            ),
        ];
      } else {
        display = document;
      }
    }
    value = next.copyWith(
      selections: CodeLineSelections.normalize(display, primaryIndex),
    );
    makeCursorCenterIfInvisible();
  }
}

class _OccurrenceText {
  factory _OccurrenceText(CodeLines lines, TextLineBreak lineBreak) {
    final text = StringBuffer();
    final starts = <int>[];
    var folded = false;
    void writeLine(CodeLine line) {
      if (starts.isNotEmpty) text.write(lineBreak.value);
      starts.add(text.length);
      text.write(line.text);
      if (line.chunkParent) {
        folded = true;
        line.chunks.forEach(writeLine);
      }
    }

    for (final segment in lines.segments) {
      segment.codeLines.forEach(writeLine);
    }
    return _OccurrenceText._(lines, text.toString(), folded, starts);
  }

  _OccurrenceText._(this.lines, this.text, this.folded, this.starts);

  final CodeLines lines;
  final String text;
  final bool folded;
  final List<int> starts;

  int _offset(CodeLinePosition point) =>
      starts[folded ? lines.index2lineIndex(point.index) : point.index] +
      point.offset;

  _Occurrence occurrenceOf(CodeLineSelection selection) => (
    start: _offset(selection.start),
    end: _offset(selection.end),
    reversed: selection.extent.isBefore(selection.base),
  );

  CodeLinePosition positionAt(int offset) {
    var lo = 0;
    var hi = starts.length;
    while (lo + 1 < hi) {
      final middle = (lo + hi) ~/ 2;
      if (starts[middle] <= offset) {
        lo = middle;
      } else {
        hi = middle;
      }
    }
    return CodeLinePosition(index: lo, offset: offset - starts[lo]);
  }
}

_Occurrence? _nextUnselected(
  String text,
  String word,
  List<_Occurrence> selections,
  int from,
  int until,
) {
  while (from < until) {
    final start = text.indexOf(word, from);
    if (start < 0 || start >= until) return null;
    final end = start + word.length;
    if (!_overlapsOccurrence(selections, start, end))
      return (start: start, end: end, reversed: false);
    from = start + 1;
  }
  return null;
}

bool _overlapsOccurrence(List<_Occurrence> selections, int start, int end) {
  var lo = 0;
  var hi = selections.length;
  while (lo < hi) {
    final mid = (lo + hi) ~/ 2;
    final range = selections[mid];
    if (range.end < start || range.end == start && range.start != range.end) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo == selections.length) return false;
  final candidate = selections[lo];
  return candidate.start < end ||
      candidate.start == end && candidate.start == candidate.end;
}
