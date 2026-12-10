import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../model/protocol.dart';
import '../intel/intel_bridge.dart';
import '../intel/intel_document.dart';

class RunTargetsModel extends ChangeNotifier {
  RunTargetsModel({
    required this.doc,
    required this.bridge,
    required this.call,
    required this.root,
    this.tooLarge,
  }) {
    _changes = doc.changes.listen((_) => _schedule());
    updatePath();
  }
  final IntelDocument doc;
  final IntelBridge bridge;
  final JsonRpc call;
  final String root;
  final bool Function()? tooLarge;
  late final StreamSubscription<Object?> _changes;
  Map<int, List<RunTarget>> byLine = const {};
  String? _path;
  Future<({String cwd, List<RunTemplate> templates})>? _settings;
  Timer? _timer;
  int _generation = 0;
  bool _disposed = false;

  void updatePath() {
    if (_path == doc.path) return;
    _path = doc.path;
    _settings = null;
    _timer?.cancel();
    _clear();
    unawaited(_refresh(++_generation));
  }

  void _schedule() {
    final generation = ++_generation;
    _timer?.cancel();
    _clear();
    _timer = Timer(
      const Duration(milliseconds: 500),
      () => unawaited(_refresh(generation)),
    );
  }

  Future<void> _refresh(int generation) async {
    final lang = doc.lang;
    final path = doc.path;
    if (lang == null || tooLarge?.call() == true || doc.lineCount > 50000) {
      return;
    }
    final settings = await (_settings ??= _load(path, lang));
    if (_disposed || generation != _generation || doc.path != path) return;
    final revision = doc.revision;
    try {
      final targets = await bridge.runTargets(
        lang: lang,
        path: path,
        root: root,
        cwd: settings.cwd,
        text: doc.text,
        templates: settings.templates,
      );
      if (_disposed ||
          generation != _generation ||
          doc.path != path ||
          doc.revision != revision) {
        return;
      }
      final lines = <int, List<RunTarget>>{};
      for (final target in targets.take(2000)) {
        lines.putIfAbsent(target.line, () => []).add(target);
      }
      byLine = lines;
      notifyListeners();
    } catch (_) {
      if (generation == _generation) _clear();
    }
  }

  Future<({String cwd, List<RunTemplate> templates})> _load(
    String path,
    String lang,
  ) async {
    var cwd = root;
    var templates = const <RunTemplate>[];
    try {
      cwd = (await call('fs.project_dir', {'path': path}))['dir'] as String;
    } catch (_) {
      // A workspace root remains usable when no project directory is available.
    }
    if (_disposed || _path != path) return (cwd: cwd, templates: templates);
    try {
      final result = await call('editor.settings', {'lang': lang});
      templates = [
        for (final entry
            in (result['run_templates'] as List).whereType<JsonObject>().take(
              1,
            ))
          RunTemplate(
            lang: entry['lang'] as String,
            test: entry['test'] as String?,
            main: entry['main'] as String?,
          ),
      ];
    } catch (_) {
      // Rust supplies defaults for languages with built-in templates.
    }
    return (cwd: cwd, templates: templates);
  }

  void _clear() {
    if (byLine.isEmpty || _disposed) return;
    byLine = const {};
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    _generation++;
    _timer?.cancel();
    unawaited(_changes.cancel());
    super.dispose();
  }
}
