import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';

import '../model/protocol.dart';
import 'intel/intel_bridge.dart' as fx;
import 'intel/intel_document.dart';
import 'protocol.dart';

class EditorDiagnostics extends ChangeNotifier {
  EditorDiagnostics(this._backend);

  final fx.DiagnosticsBackend _backend;
  String? lastChangedPath;

  void onLspEvent(JsonObject event) {
    if (event['method'] != 'textDocument/publishDiagnostics' ||
        event['token'] != null) {
      return;
    }
    onPublish(jsonEncode(event['params']));
  }

  /// Applies `textDocument/publishDiagnostics` parameters given as JSON text.
  void onPublish(String paramsJson) {
    final path = _backend.applyPublish(paramsJson: paramsJson);
    if (path != null) _changed(path);
  }

  bool applyPull(String path, String response) {
    final updated = _backend.applyPull(path: path, response: response);
    if (updated) _changed(path);
    return updated;
  }

  String? resultId(String path) => _backend.resultId(path: path);
  List<fx.Diagnostic> forPath(String path) => _backend.forPath(path: path);
  fx.DiagnosticCounts get totals => _backend.counts();
  List<fx.PathSummary> summary() => _backend.summary();

  ({int errors, int warnings}) countsFor(String path) {
    final summary = _backend
        .summary()
        .where((item) => item.path == path)
        .firstOrNull;
    return (errors: summary?.errors ?? 0, warnings: summary?.warnings ?? 0);
  }

  void shift(String path, List<Change> changes) {
    _backend.shift(path: path, changes: changes.map(fx.toFxChange).toList());
    _changed(path);
  }

  void remove(String path) {
    _backend.remove(path: path);
    _changed(path);
  }

  void clear() {
    _backend.clear();
    _changed(null);
  }

  VoidCallback attach(IntelDocument doc, {bool retainOnDetach = false}) {
    final sub = doc.changes.listen((batch) => shift(doc.path, batch.changes));
    return () {
      unawaited(sub.cancel());
      if (!retainOnDetach) remove(doc.path);
    };
  }

  void _changed(String? path) {
    lastChangedPath = path;
    notifyListeners();
  }

  @override
  void dispose() {
    _backend.dispose();
    super.dispose();
  }
}

class UnderlineRange {
  const UnderlineRange(
    this.start,
    this.end,
    this.severity, {
    this.tags = const [],
  });
  final int start, end;
  final String severity;
  final List<String> tags;
}

List<UnderlineRange> underlinesForLine(
  List<fx.Diagnostic> all,
  int line,
  String lineText,
) {
  if (lineText.isEmpty) return const [];
  final ranges = <UnderlineRange>[];
  for (final diagnostic in all) {
    final range = diagnostic.range;
    if (range.start.line > line || range.end.line < line) continue;
    final startColumn = line == range.start.line ? range.start.character : 0;
    final endColumn = line == range.end.line
        ? range.end.character
        : lineText.length;
    if (line > range.start.line && endColumn == 0) continue;
    var start = utf16Column(lineText, startColumn);
    var end = utf16Column(lineText, endColumn);
    if (start > end) continue;
    if (start == end) {
      if (start == lineText.length) {
        start = utf16Column(lineText, start - 1);
      } else {
        end++;
        if (utf16Column(lineText, end) < end) end++;
      }
    }
    ranges.add(
      UnderlineRange(start, end, diagnostic.severity, tags: diagnostic.tags),
    );
  }
  return ranges;
}
