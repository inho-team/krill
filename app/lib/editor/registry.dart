import 'package:re_editor/re_editor.dart';

import 'document.dart';
import 'editorconfig.dart';
import 'rpc.dart';
import 'syntax.dart';

class _Entry {
  _Entry(this.doc);
  final EditorDocument doc;
  int refs = 1;
}

class DocRegistry {
  DocRegistry({required this.rpc, this.syntax, this.readConfig});

  final EditorRpc rpc;
  final SyntaxHighlighterFactory? syntax;
  final Future<String?> Function(String path)? readConfig;
  final _entries = <String, _Entry>{};
  final _aliases = <String, String>{};
  Future<void> _operations = Future.value();
  void Function(String from, String to)? onRename;

  String canonicalPath(String path) => _aliases[path] ?? path;

  // The daemon tracks one attachment per connection and canonical path.
  // Resolve aliases before a concurrent final release can close it.
  Future<T> _serialize<T>(Future<T> Function() operation) {
    final result = _operations.then((_) => operation());
    _operations = result.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    return result;
  }

  Future<EditorDocument> acquire(String path) => _serialize(() async {
    if (_entries[canonicalPath(path)] case final entry?) {
      entry.refs++;
      return entry.doc;
    }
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
    _Entry? shared;
    await doc.open(
      claimPath: (canonical) {
        shared = _entries[canonical];
        return shared == null;
      },
    );
    if (shared case final entry?) {
      _aliases[path] = entry.doc.path;
      entry.refs++;
      await doc.close();
      doc.dispose();
      return entry.doc;
    }
    _entries[doc.path] = _Entry(doc);
    if (path != doc.path) _aliases[path] = doc.path;
    return doc;
  });

  Future<void> release(EditorDocument doc) => _serialize(() async {
    final entry = _entries[doc.path];
    if (entry == null || !identical(entry.doc, doc) || --entry.refs > 0) {
      return;
    }
    _entries.remove(doc.path);
    _aliases.removeWhere((_, canonical) => canonical == doc.path);
    try {
      await doc.close();
    } finally {
      doc.dispose();
    }
  });

  void rekey(String from, String to) {
    final entry = _entries.remove(from);
    _aliases.removeWhere((_, canonical) => canonical == from);
    if (entry != null) _entries[to] = entry;
  }
}
