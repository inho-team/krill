part of re_editor;

Iterable<CodeLineSelection> _visibleSelections(
  List<CodeLineSelection> selections,
  List<CodeLineRenderParagraph> paragraphs,
) sync* {
  if (paragraphs.isEmpty) return;
  final first = paragraphs.first.index;
  final last = paragraphs.last.index;
  var lower = 0;
  var upper = selections.length;
  while (lower < upper) {
    final middle = (lower + upper) ~/ 2;
    if (selections[middle].endIndex < first) {
      lower = middle + 1;
    } else {
      upper = middle;
    }
  }
  for (var i = lower; i < selections.length; i++) {
    final selection = selections[i];
    if (selection.startIndex > last) break;
    yield selection;
  }
}

@visibleForTesting
List<Rect> debugCodeFieldCaretRects(RenderObject render) {
  final field = render as _CodeFieldRender;
  return field._foregroundRender
      .find<_CodeFieldCursorPainter>()
      .rects(field.size, field)
      .toList();
}

@visibleForTesting
List<Rect> debugCodeFieldSelectionRects(RenderObject render) {
  final field = render as _CodeFieldRender;
  return field._backgroundRender
      .find<_CodeFieldSelectionPainter>()
      .rects(field)
      .toList();
}

@visibleForTesting
int debugCodeFieldLastPaintedSelectionCount(RenderObject render) {
  final field = render as _CodeFieldRender;
  return field._backgroundRender
      .find<_CodeFieldSelectionPainter>()
      ._lastPaintedSelectionCount;
}
