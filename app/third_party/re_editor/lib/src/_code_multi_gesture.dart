part of re_editor;

extension _ColumnSelectionGestures on _CodeSelectionGestureDetectorState {
  bool get _isAltPressed =>
      HardwareKeyboard.instance.isAltPressed && !_isShiftPressed;

  void _onAltTapDown(Offset position) {
    _pointerTapTimestamp = null;
    _pointerTapPosition = null;
    _handleByNextEvent = false;
    _anchorSelection = null;
    if (!_tapping) return;
    final field = render;
    final local = field.globalToLocal(position);
    final at = field.calculateTextPosition(local);
    if (at == null) return;
    _columnAnchor = (
      line: at.index,
      x: local.dx + field.paintOffset.dx - field.paddingLeft,
    );
    widget.controller.toggleCaretAt(at);
    widget.selectionOverlayController.hideToolbar();
  }

  void _onAltDrag(Offset position) {
    final anchor = _columnAnchor;
    if (anchor == null || widget.controller.isComposing) return;
    final field = render;
    final local = field.globalToLocal(position);
    final halfLine = field.lineHeight / 2;
    final at = field.calculateTextPosition(
      Offset(
        local.dx.clamp(0, field.size.width),
        local.dy.clamp(halfLine, max(halfLine, field.size.height - halfLine)),
      ),
    );
    if (at == null) return;
    final x = local.dx + field.paintOffset.dx - field.paddingLeft;
    var first = min(anchor.line, at.index);
    var last = max(anchor.line, at.index);
    if (last - first + 1 > kCodeMaxSelections) {
      if (at.index == first) {
        last = first + kCodeMaxSelections - 1;
      } else {
        first = last - kCodeMaxSelections + 1;
      }
    }
    widget.controller.setSelections([
      for (var line = first; line <= last; line++)
        _columnRange(field, line, anchor.x, x),
    ], primaryIndex: at.index - first);
  }
}

CodeLineSelection _columnRange(
  _CodeFieldRender field,
  int line,
  double start,
  double end,
) {
  final paragraph =
      field.findDisplayParagraphByLineIndex(line)?.paragraph ??
      field._buildParagraph(line);
  final y = paragraph.preferredLineHeight / 2;
  final base = paragraph.getPosition(Offset(start, y));
  final extent = paragraph.getPosition(Offset(end, y));
  return CodeLineSelection(
    baseIndex: line,
    baseOffset: base.offset,
    baseAffinity: base.affinity,
    extentIndex: line,
    extentOffset: extent.offset,
    extentAffinity: extent.affinity,
  );
}
