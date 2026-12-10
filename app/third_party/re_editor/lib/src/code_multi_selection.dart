part of re_editor;

/// Maximum number of selections allowed in one editor.
const int kCodeMaxSelections = 10000;

/// Immutable selections in document order, with one primary selection.
class CodeLineSelections {
  const CodeLineSelections.single(CodeLineSelection selection)
    : _single = selection,
      _many = null,
      primaryIndex = 0;

  CodeLineSelections._(List<CodeLineSelection> items, this.primaryIndex)
    : _many = List.unmodifiable(items),
      _single = null;

  final CodeLineSelection? _single;
  final List<CodeLineSelection>? _many;
  final int primaryIndex;

  List<CodeLineSelection> get items => _many ?? List.unmodifiable([_single!]);
  CodeLineSelection get primary => _single ?? _many![primaryIndex];
  bool get isMultiple => _many != null;

  /// Sorts and merges overlaps, keeping the direction of the primary range.
  static CodeLineSelections normalize(
    List<CodeLineSelection> items,
    int primaryIndex,
  ) {
    if (items.isEmpty) {
      return const CodeLineSelections.single(CodeLineSelection.zero());
    }
    if (items.length == 1) return CodeLineSelections.single(items.single);
    primaryIndex = primaryIndex.clamp(0, items.length - 1);
    List<int>? order;
    var previousStart = items.first.start;
    for (var i = 1; i < items.length; i++) {
      final start = items[i].start;
      if (start.isBefore(previousStart)) {
        order = List<int>.generate(items.length, (index) => index)
          ..sort((a, b) {
            final byStart = _comparePositions(items[a].start, items[b].start);
            return byStart == 0 ? a.compareTo(b) : byStart;
          });
        break;
      }
      previousStart = start;
    }
    final merged = <CodeLineSelection>[];
    var primary = 0;
    var lastIsPrimary = false;
    for (var i = 0; i < items.length; i++) {
      final index = order?[i] ?? i;
      final selection = items[index];
      final isPrimary = index == primaryIndex;
      if (merged.isNotEmpty && _selectionsOverlap(merged.last, selection)) {
        final previous = merged.last;
        final start = previous.start;
        final end = selection.end.isAfter(previous.end)
            ? selection.end
            : previous.end;
        final direction = isPrimary ? selection : previous;
        merged[merged.length - 1] = _selectionBetween(
          start,
          end,
          reversed: direction.extent.isBefore(direction.base),
        );
        lastIsPrimary = lastIsPrimary || isPrimary;
      } else {
        merged.add(selection);
        lastIsPrimary = isPrimary;
      }
      if (lastIsPrimary) primary = merged.length - 1;
    }
    return merged.length == 1
        ? CodeLineSelections.single(merged.single)
        : CodeLineSelections._(merged, primary);
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is CodeLineSelections &&
          other.primaryIndex == primaryIndex &&
          other._single == _single &&
          listEquals(other._many, _many);

  @override
  int get hashCode =>
      Object.hash(primaryIndex, _single, Object.hashAll(_many ?? const []));
}

int _comparePositions(CodeLinePosition a, CodeLinePosition b) {
  final lines = a.index.compareTo(b.index);
  return lines == 0 ? a.offset.compareTo(b.offset) : lines;
}

bool _selectionsOverlap(CodeLineSelection a, CodeLineSelection b) {
  final comparison = _comparePositions(a.end, b.start);
  return comparison > 0 || comparison == 0 && (a.isCollapsed || b.isCollapsed);
}

CodeLineSelection _selectionBetween(
  CodeLinePosition start,
  CodeLinePosition end, {
  bool reversed = false,
}) {
  final base = reversed ? end : start;
  final extent = reversed ? start : end;
  return CodeLineSelection(
    baseIndex: base.index,
    baseOffset: base.offset,
    baseAffinity: base.affinity,
    extentIndex: extent.index,
    extentOffset: extent.offset,
    extentAffinity: extent.affinity,
  );
}
