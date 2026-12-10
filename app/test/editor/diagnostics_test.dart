import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/diagnostics.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/intel/intel_document.dart';

import 'document_test.dart' show FakeEditorRpc, flush, path;
import 'fakes.dart';

void main() {
  late FakeDiagnosticsBackend backend;
  late EditorDiagnostics diagnostics;
  setUp(() {
    backend = FakeDiagnosticsBackend()..publishedPath = path;
    diagnostics = EditorDiagnostics(backend);
  });
  tearDown(() => diagnostics.dispose());

  test('publish_event_forwards_params_json_to_backend', () {
    var calls = 0;
    diagnostics.addListener(() => calls++);
    diagnostics.onLspEvent({
      'method': 'textDocument/publishDiagnostics',
      'params': {'diagnostics': []},
    });
    expect(backend.publishedJson, '{"diagnostics":[]}');
    expect(diagnostics.lastChangedPath, path);
    expect(calls, 1);
  });

  test('event_with_token_is_not_treated_as_diagnostics', () {
    diagnostics.onLspEvent({
      'method': 'textDocument/publishDiagnostics',
      'token': 'reply-me',
    });
    expect(backend.publishedJson, isNull);
  });

  test('attach_shifts_on_change_batches_and_detach_removes', () async {
    final doc = EditorDocument(path: path, rpc: FakeEditorRpc());
    await doc.open();
    final detach = diagnostics.attach(
      EditorDocumentIntel(doc, FakeIntelBridge()),
    );
    doc.controller.replaceSelection('x');
    await flush();
    expect(backend.shifted.single, (path, 'x'));
    detach();
    expect(backend.removed, [path]);
    await doc.close();
    doc.dispose();
  });

  test('counts_for_path_from_summary', () {
    backend.summaries = const [
      fx.PathSummary(path: path, errors: 3, warnings: 5),
    ];
    expect(diagnostics.countsFor(path), (errors: 3, warnings: 5));
    expect(diagnostics.countsFor('/closed.rs'), (errors: 0, warnings: 0));
  });

  test('multi_line_diagnostic_split_per_line', () {
    final all = [fakeDiagnostic(2, 5, 4, 3)];
    for (final (line, expected) in [(2, (5, 8)), (3, (0, 8)), (4, (0, 3))]) {
      final range = underlinesForLine(all, line, '12345678').single;
      expect((range.start, range.end), expected);
    }
  });

  test('underline_range_clamps_to_line_and_pulls_surrogate_to_pair_start', () {
    final range = underlinesForLine(
      [fakeDiagnostic(0, 2, 0, 99)],
      0,
      'a😀b',
    ).single;
    expect((range.start, range.end), (1, 4));
  });

  test('empty_range_widens_to_one_char', () {
    final range = underlinesForLine(
      [fakeDiagnostic(0, 3, 0, 3)],
      0,
      'a😀',
    ).single;
    expect((range.start, range.end), (1, 3));
  });
}
