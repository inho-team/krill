import 'document.dart';
import 'rpc.dart';
import 'syntax.dart';

class _Entry {
  _Entry(this.doc) : opening = doc.open();
  final EditorDocument doc;
  final Future<void> opening;
  int refs = 0;
}

class DocRegistry {
  DocRegistry({required this.rpc, this.syntax});

  final EditorRpc rpc;
  final SyntaxHighlighterFactory? syntax;
  final _entries = <String, _Entry>{};

  Future<EditorDocument> acquire(String path) async {
    final entry = _entries.putIfAbsent(
      path,
      () => _Entry(EditorDocument(path: path, rpc: rpc, syntax: syntax)),
    );
    entry.refs++;
    await entry.opening;
    return entry.doc;
  }

  Future<void> release(EditorDocument doc) async {
    final entry = _entries[doc.path];
    if (entry == null || !identical(entry.doc, doc) || --entry.refs > 0) return;
    _entries.remove(doc.path);
    try {
      await doc.close();
    } finally {
      doc.dispose();
    }
  }

  void rekey(String from, String to) {
    final entry = _entries.remove(from);
    if (entry != null) _entries[to] = entry;
  }
}
