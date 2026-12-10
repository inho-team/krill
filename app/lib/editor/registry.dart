import 'package:re_editor/re_editor.dart';

import 'document.dart';
import 'editorconfig.dart';
import 'rpc.dart';
import 'syntax.dart';

class _Entry {
  _Entry(this.doc);
  final EditorDocument doc;
  late final Future<void> ready = doc.finishOpen();
  int refs = 1;
}

class DocRegistry {
  DocRegistry({required this.rpc, this.syntax, this.readConfig});

  final EditorRpc rpc;
  final SyntaxHighlighterFactory? syntax;
  final Future<String?> Function(String path)? readConfig;
  final _entries = <String, _Entry>{};
  final _failedOpens = <EditorDocument>{};
  final _aliases = <String, String>{};
  Future<void> _operations = Future.value();
  void Function(String from, String to)? onRename;
  void Function(String path)? onClose;

  String canonicalPath(String path) => _aliases[path] ?? path;

  EditorDocument? openDocument(String path) =>
      _entries[canonicalPath(path)]?.doc;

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

  _Entry? _retain(String canonical) {
    final entry = _entries[canonical];
    if (entry != null) entry.refs++;
    return entry;
  }

  Future<EditorDocument> acquire(String path) async {
    if (_retain(canonicalPath(path)) case final cached?) {
      await cached.ready;
      return cached.doc;
    }
    final config = readConfig == null
        ? const EditorConfig()
        : await resolveEditorConfig(path, readConfig!);
    EditorDocument? redundant;
    final entry = await _serialize(() async {
      if (_retain(canonicalPath(path)) case final cached?) return cached;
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
      await doc.attach(
        claimPath: (canonical) {
          shared = _retain(canonical);
          return shared == null;
        },
      );
      if (shared case final existing?) {
        _aliases[path] = existing.doc.path;
        redundant = doc;
        return existing;
      }
      final entry = _Entry(doc);
      if (!doc.isAttached) {
        _failedOpens.add(doc);
        return entry;
      }
      if (path != doc.path) _aliases[path] = doc.path;
      return _entries[doc.path] = entry;
    });
    if (redundant case final doc?) {
      try {
        await doc.close();
      } finally {
        doc.dispose();
      }
    }
    await entry.ready;
    return entry.doc;
  }

  Future<void> release(EditorDocument doc) => _serialize(() async {
    final path = doc.path;
    final wasOpen = !_failedOpens.remove(doc);
    if (wasOpen) {
      final entry = _entries[path];
      if (entry == null || !identical(entry.doc, doc) || --entry.refs > 0) {
        return;
      }
      _entries.remove(path);
      _aliases.removeWhere((_, canonical) => canonical == path);
    }
    try {
      await doc.close();
    } finally {
      doc.dispose();
      if (wasOpen) onClose?.call(path);
    }
  });

  void rekey(String from, String to) {
    final entry = _entries.remove(from);
    _aliases.removeWhere((_, canonical) => canonical == from);
    if (entry != null) _entries[to] = entry;
  }
}
