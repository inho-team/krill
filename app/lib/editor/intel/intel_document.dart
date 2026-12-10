import 'package:re_editor/re_editor.dart' show CodeLine;

import '../document.dart';
import '../lsp/lsp_client.dart';
import '../protocol.dart';
import 'intel_bridge.dart' show IntelBridge;

abstract interface class IntelDocument {
  String get path;
  String? get lang;
  int get version;
  int get revision;
  String get text;
  int get lineCount;
  bool get editable;
  Pos get caret;
  DocRange? get selection;
  LspTarget get target;
  Stream<DocChangeBatch> get changes;

  String lineText(int docLine);
  Future<bool> synchronizeEdits();
  Future<void> applyLocalEdits(List<Change> changes, {Pos? caretAfter});
}

class EditorDocumentIntel implements IntelDocument {
  EditorDocumentIntel(this.doc, this.bridge);

  final EditorDocument doc;
  final IntelBridge bridge;

  @override
  String get path => doc.path;
  @override
  String? get lang => bridge.langOf(path: path);
  @override
  int get version => doc.version;
  @override
  int get revision => doc.revision;
  @override
  String get text => doc.controller.text;
  @override
  int get lineCount => doc.controller.lineCount;
  @override
  bool get editable => doc.leasedByMe && !doc.readOnly;
  @override
  LspTarget get target => LspTarget.path(path);
  @override
  Stream<DocChangeBatch> get changes => doc.changeBatches;

  @override
  Pos get caret {
    final extent = doc.controller.selection.extent;
    return _position(extent.index, extent.offset);
  }

  @override
  DocRange? get selection {
    final selection = doc.controller.selection;
    if (selection.isCollapsed) return null;
    return DocRange(
      _position(selection.startIndex, selection.startOffset),
      _position(selection.endIndex, selection.endOffset),
    );
  }

  Pos _position(int display, int offset) {
    final line = doc.docLineOf(display).clamp(0, lineCount - 1);
    return Pos(line, utf16Column(lineText(line), offset));
  }

  @override
  String lineText(int docLine) {
    final display = doc.displayLineOf(docLine);
    return display < 0
        ? ''
        : _line(
            doc.controller.codeLines[display],
            docLine - doc.docLineOf(display),
          );
  }

  static String _line(CodeLine line, int offset) {
    if (offset == 0) return line.text;
    offset--;
    for (final chunk in line.chunks) {
      final count = chunk.lineCount;
      if (offset < count) return _line(chunk, offset);
      offset -= count;
    }
    return '';
  }

  @override
  Future<bool> synchronizeEdits() => doc.synchronizeEdits();

  @override
  Future<void> applyLocalEdits(List<Change> changes, {Pos? caretAfter}) =>
      doc.applyLocalEdits(changes, caretAfter: caretAfter);
}

int utf16Column(String text, int column) {
  final offset = column.clamp(0, text.length);
  if (offset == 0 || offset == text.length) return offset;
  final before = text.codeUnitAt(offset - 1);
  final after = text.codeUnitAt(offset);
  return before >= 0xD800 &&
          before <= 0xDBFF &&
          after >= 0xDC00 &&
          after <= 0xDFFF
      ? offset - 1
      : offset;
}
