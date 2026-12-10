import 'package:re_editor/re_editor.dart';

import 'document.dart';
import 'editorconfig.dart';
import 'rpc.dart';
import 'syntax.dart';

class _Entry {
  _Entry(this.opening);
  final Future<EditorDocument> opening;
  int refs = 0;
}

class DocRegistry {
  DocRegistry({required this.rpc, this.syntax, this.readConfig});

  final EditorRpc rpc;
  final SyntaxHighlighterFactory? syntax;
  final Future<String?> Function(String path)? readConfig;
  final _entries = <String, _Entry>{};
  void Function(String from, String to)? onRename;

  Future<EditorDocument> acquire(String path) async {
    final entry = _entries.putIfAbsent(path, () => _Entry(_open(path)));
    entry.refs++;
    return entry.opening;
  }

  Future<EditorDocument> _open(String path) async {
    final config = readConfig == null
        ? const EditorConfig()
        : await resolveEditorConfig(path, readConfig!);
    final doc = EditorDocument(
      path: path,
      rpc: rpc,
      syntax: syntax,
      codeOptions: CodeLineOptions(
        indentSize: config.indentSize,
        useTabs: config.useTabs,
      ),
    );
    doc.onRename = (from, to) {
      rekey(from, to);
      onRename?.call(from, to);
    };
    await doc.open();
    return doc;
  }

  Future<void> release(EditorDocument doc) async {
    final entry = _entries[doc.path];
    if (entry == null ||
        !identical(await entry.opening, doc) ||
        !identical(_entries[doc.path], entry) ||
        --entry.refs > 0) {
      return;
    }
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
