import 'dart:async';

import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart';
import 'package:krill_app/editor/intel/intel_document.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/protocol.dart' as doc;

class FakeIntelBridge implements IntelBridge {
  SemanticLegend? legend;

  @override
  String? langOf({required String path}) =>
      path.endsWith('.rs') ? 'rust' : null;

  @override
  SemanticLegend? semanticLegend({
    required String capabilitiesJson,
    required String lang,
  }) => legend;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class FakeDiagnosticsBackend implements DiagnosticsBackend {
  String? publishedPath, publishedJson, lastPull, previousId;
  String? lastPullPath;
  List<PathSummary> summaries = const [];
  final byPath = <String, List<Diagnostic>>{};
  final shifted = <(String, String)>[];
  final removed = <String>[];

  @override
  String? applyPublish({required String paramsJson}) {
    publishedJson = paramsJson;
    return publishedPath;
  }

  @override
  bool applyPull({required String path, required String response}) {
    lastPullPath = path;
    lastPull = response;
    return true;
  }

  @override
  String? resultId({required String path}) => previousId;

  @override
  List<Diagnostic> forPath({required String path}) => byPath[path] ?? const [];

  @override
  DiagnosticCounts counts() => DiagnosticCounts(
    errors: summaries.fold(0, (total, path) => total + path.errors),
    warnings: summaries.fold(0, (total, path) => total + path.warnings),
    information: 0,
    hints: 0,
  );

  @override
  List<PathSummary> summary() => summaries;

  @override
  void shift({required String path, required List<Change> changes}) {
    shifted.addAll(changes.map((c) => (path, c.text)));
  }

  @override
  void remove({required String path}) {
    removed.add(path);
    byPath.remove(path);
  }

  @override
  void clear() => byPath.clear();

  @override
  void dispose() {}
}

Diagnostic fakeDiagnostic(
  int line,
  int start,
  int endLine,
  int end, {
  String severity = 'error',
  List<String> tags = const [],
  String message = 'Diagnostic',
}) => Diagnostic(
  range: Range(
    start: Position(line: line, character: start),
    end: Position(line: endLine, character: end),
  ),
  severity: severity,
  message: message,
  tags: tags,
  rawJson: '{}',
);

class FakeIntelDocument implements IntelDocument {
  @override
  String path = '/p/a.rs';
  @override
  String? lang = 'rust';
  @override
  var version = 1;
  @override
  var revision = 1;
  @override
  var text = '';
  @override
  var editable = true;
  @override
  var caret = const doc.Pos(0, 0);
  @override
  doc.DocRange? selection;
  @override
  int get lineCount => text.split('\n').length;
  @override
  LspTarget get target => LspTarget.path(path);

  final batches = StreamController<DocChangeBatch>.broadcast();
  final applied = <List<doc.Change>>[];
  doc.Pos? appliedCaret;

  @override
  Stream<DocChangeBatch> get changes => batches.stream;

  @override
  String lineText(int docLine) =>
      text.split('\n').elementAtOrNull(docLine) ?? '';

  @override
  Future<bool> synchronizeEdits() async => true;

  @override
  Future<void> applyLocalEdits(
    List<doc.Change> changes, {
    doc.Pos? caretAfter,
  }) async {
    applied.add(changes);
    appliedCaret = caretAfter;
  }
}
