import 'package:flutter/widgets.dart';
import 'package:re_editor/re_editor.dart';

import '../../document.dart';
import '../../intel/intel_document.dart';
import '../../protocol.dart';

abstract interface class EditorGeometry {
  Pos? positionAt(Offset global);
  Rect? caretRect();
  Rect? rangeRect(DocRange range);
  double? lineEndX(int docLine);
  Rect get bounds;
  ({int first, int last})? get visibleLines;
  Listenable get scroll;
}

class ReEditorGeometry implements EditorGeometry {
  ReEditorGeometry(this.key, this.doc);

  final GlobalKey<CodeEditorState> key;
  final EditorDocument doc;
  static const _empty = AlwaysStoppedAnimation(null);

  @override
  Pos? positionAt(Offset global) {
    final position = key.currentState?.positionAt(global);
    if (position == null) return null;
    final line = doc.docLineOf(position.index);
    if (line < 0) return null;
    final text = doc.controller.codeLines[position.index].text;
    return Pos(line, utf16Column(text, position.offset));
  }

  @override
  Rect? caretRect() =>
      key.currentState?.caretRect(doc.controller.selection.extent);

  int? _visibleLine(int line) {
    final display = doc.displayLineOf(line);
    return display >= 0 && doc.docLineOf(display) == line ? display : null;
  }

  @override
  Rect? rangeRect(DocRange range) {
    final display = _visibleLine(range.start.line);
    final state = key.currentState;
    if (display == null || state == null) return null;
    final text = doc.controller.codeLines[display].text;
    final start = utf16Column(text, range.start.character);
    final end = range.start.line == range.end.line
        ? utf16Column(text, range.end.character)
        : text.length;
    if (end < start) return null;
    return state
            .rangeRects(display, TextRange(start: start, end: end))
            .firstOrNull ??
        (start == end
            ? state.caretRect(CodeLinePosition(index: display, offset: start))
            : null);
  }

  @override
  double? lineEndX(int docLine) {
    final display = _visibleLine(docLine);
    if (display == null) return null;
    final column = doc.controller.codeLines[display].length;
    final pos = Pos(docLine, column);
    return rangeRect(DocRange(pos, pos))?.left;
  }

  void reveal(Pos at) {
    final state = key.currentState;
    if (state == null) return;
    final line = at.line.clamp(0, doc.controller.lineCount - 1);
    var display = doc.displayLineOf(line);
    while (display >= 0 &&
        doc.docLineOf(display) != line &&
        doc.controller.codeLines[display].chunkParent) {
      doc.controller.expandChunk(display);
      display = doc.displayLineOf(line);
    }
    if (display < 0) return;
    final column = utf16Column(
      doc.controller.codeLines[display].text,
      at.character,
    );
    doc.controller.selection = CodeLineSelection.collapsed(
      index: display,
      offset: column,
    );
    state.reveal(CodeLinePosition(index: display, offset: column));
  }

  @override
  Rect get bounds {
    final render = key.currentContext?.findRenderObject();
    if (render is! RenderBox || !render.hasSize || !render.attached) {
      return Rect.zero;
    }
    return Rect.fromPoints(
      render.localToGlobal(Offset.zero),
      render.localToGlobal(render.size.bottomRight(Offset.zero)),
    );
  }

  @override
  ({int first, int last})? get visibleLines {
    if (key.currentState?.visibleLines case (final first, final last)) {
      return (first: doc.docLineOf(first), last: doc.docLineOf(last));
    }
    return null;
  }

  @override
  Listenable get scroll => key.currentState?.visibleLinesListenable ?? _empty;
}
