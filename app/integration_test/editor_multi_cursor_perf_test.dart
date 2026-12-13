import 'dart:io';
import 'dart:ui' show FrameTiming;

import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:krill_app/editor/decorations.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/editor/rpc.dart';
import 'package:krill_app/editor/syntax.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/main.dart' show initializeBridge;
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/session.dart' show Session;
import 'package:krill_app/theme/tokens.dart';
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';
import 'package:window_manager/window_manager.dart';

const _size = Size(1280, 800);
const _fixture = String.fromEnvironment(
  'KRILL_MULTI_CURSOR_FIXTURE',
  defaultValue: 'build/editor_multi_cursor_fixture.rs',
);
const _probe = 'krill_mc_probe';

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  binding.framePolicy = LiveTestWidgetsFlutterBindingFramePolicy.onlyPumps;
  setUpAll(initializeBridge);

  testWidgets('profile 100 carets in a 10000-line Rust document', (
    tester,
  ) async {
    await windowManager.ensureInitialized();
    await windowManager.setSize(_size);
    await tester.binding.setSurfaceSize(_size);
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final source = await File(_fixture).readAsString();
    expect(source.split('\n'), hasLength(10000));

    final scattered = [for (var line = 50; line < 10000; line += 100) line];
    final editorA = await _ProfileEditor.mount(tester, source);
    await editorA.prepare(tester, scattered, primary: 0);
    final editA = await _measureTyping(
      tester,
      binding,
      editorA.controller,
      'A',
    );
    final edited = editorA.controller.text;
    final undoMs = _measure(editorA.controller.undo);
    expect(editorA.controller.text, editA.beforeLast);
    final redoMs = _measure(editorA.controller.redo);
    expect(editorA.controller.text, edited);
    await editorA.close(tester);

    final clustered = [for (var line = 5000; line < 5100; line++) line];
    final editorB = await _ProfileEditor.mount(tester, source);
    await editorB.prepare(tester, clustered, primary: 50);
    final editB = await _measureTyping(
      tester,
      binding,
      editorB.controller,
      'B',
    );
    await editorB.close(tester);

    final probeLines = source.split('\n');
    for (final line in scattered) {
      probeLines[line] += ' // $_probe';
    }
    final editorC = await _ProfileEditor.mount(tester, probeLines.join('\n'));
    final probeColumn = probeLines[50].length - _probe.length;
    editorC.controller.selection = CodeLineSelection(
      baseIndex: 50,
      baseOffset: probeColumn,
      extentIndex: 50,
      extentOffset: probeColumn + _probe.length,
    );
    editorC.state.reveal(editorC.controller.selection.extent);
    await tester.pump();
    late int count;
    final selectMs = _measure(
      () => count = editorC.controller.selectAllOccurrences(),
    );
    final replaceMs = _measure(() => editorC.controller.replaceSelection('x'));
    expect(editorC.controller.text, isNot(contains(_probe)));
    await editorC.close(tester);

    binding.reportData ??= {};
    binding.reportData!['multi_cursor'] = {
      'window': [1280, 800],
      'A': editA.stats,
      'B': editB.stats,
      'C': {
        'select_all_ms': selectMs,
        'replace_ms': replaceMs,
        'selections': count,
      },
      'D': {'undo_ms': undoMs, 'redo_ms': redoMs},
    };
    for (final (label, result) in [('A', editA), ('B', editB)]) {
      expect(
        result.stats['operation_p95_ms'],
        lessThanOrEqualTo(4),
        reason: label,
      );
      expect(
        result.stats['build_p95_ms'],
        lessThanOrEqualTo(8.33),
        reason: label,
      );
      expect(
        result.stats['raster_p95_ms'],
        lessThanOrEqualTo(8.33),
        reason: label,
      );
    }
    expect(count, 100);
    expect([
      selectMs,
      replaceMs,
      undoMs,
      redoMs,
    ], everyElement(lessThanOrEqualTo(16.7)));
  });
}

double _measure(void Function() operation) {
  final watch = Stopwatch()..start();
  operation();
  watch.stop();
  return watch.elapsedMicroseconds / 1000;
}

double _p95(List<double> values) {
  values.sort();
  return values[(values.length * .95).ceil() - 1];
}

Future<({Map<String, num> stats, String beforeLast})> _measureTyping(
  WidgetTester tester,
  IntegrationTestWidgetsFlutterBinding binding,
  CodeLineEditingController controller,
  String label,
) async {
  final operations = <double>[];
  final timings = <FrameTiming>[];
  late String beforeLast;
  await binding.watchPerformance(() async {
    binding.addTimingsCallback(timings.addAll);
    try {
      for (var i = 0; i < 200; i++) {
        operations.add(_measure(() => controller.replaceSelection('x')));
        await tester.pump();
      }
      for (var i = 0; i < 50; i++) {
        if (i == 49) beforeLast = controller.text;
        operations.add(_measure(controller.deleteBackward));
        await tester.pump();
      }
      await Future<void>.delayed(const Duration(milliseconds: 1200));
    } finally {
      binding.removeTimingsCallback(timings.addAll);
    }
  }, reportKey: '${label}_frames');
  expect(timings, isNotEmpty);
  return (
    stats: {
      'operations': operations.length,
      'frames': timings.length,
      'operation_p95_ms': _p95(operations),
      'build_p95_ms': _p95([
        for (final f in timings) f.buildDuration.inMicroseconds / 1000,
      ]),
      'raster_p95_ms': _p95([
        for (final f in timings) f.rasterDuration.inMicroseconds / 1000,
      ]),
    },
    beforeLast: beforeLast,
  );
}

class _ProfileEditor {
  _ProfileEditor(this.doc, this.state, this.cache, this.request);

  final EditorDocument doc;
  final CodeEditorState state;
  final SpanCache cache;
  final VoidCallback request;
  CodeLineEditingController get controller => doc.controller;

  static Future<_ProfileEditor> mount(
    WidgetTester tester,
    String source,
  ) async {
    final doc = EditorDocument(
      path: '/fixture.rs',
      rpc: _OfflineRpc(),
      syntax: rustSyntaxHighlighter,
    );
    doc.initializeSnapshot(source, editable: true);
    await doc.initializeSyntax();
    final cache = doc.spanCache!;
    final key = GlobalKey<CodeEditorState>();
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: CodeEditor(
            key: key,
            controller: doc.controller,
            autofocus: true,
            wordWrap: false,
            style: const CodeEditorStyle(fontFamily: 'Menlo', fontSize: 13),
            spanBuilder: editorSpanBuilder(
              doc: doc,
              cache: cache,
              styles: KrillEditorColors.syntax.map(
                (kind, color) => MapEntry(kind, TextStyle(color: color)),
              ),
            ),
          ),
        ),
      ),
    );
    await tester.pump();
    final state = key.currentState!;
    void request() {
      if (state.visibleLines case (final first, final last)) {
        cache.request(first, last);
      }
    }

    state.visibleLinesListenable.addListener(request);
    cache.addListener(state.refreshSpans);
    request();
    return _ProfileEditor(doc, state, cache, request);
  }

  Future<void> prepare(
    WidgetTester tester,
    List<int> lines, {
    required int primary,
  }) async {
    controller.setSelections([
      for (final line in lines)
        CodeLineSelection.collapsed(index: line, offset: 4),
    ], primaryIndex: primary);
    state.reveal(controller.selection.extent);
    await tester.pump();
    final watch = Stopwatch()..start();
    final line = lines[primary];
    while (cache.line(line) == null &&
        watch.elapsed < const Duration(seconds: 10)) {
      await Future<void>.delayed(const Duration(milliseconds: 20));
      await tester.pump();
    }
    expect(cache.line(line), isNotEmpty);
  }

  Future<void> close(WidgetTester tester) async {
    state.visibleLinesListenable.removeListener(request);
    cache.removeListener(state.refreshSpans);
    await tester.pumpWidget(const SizedBox());
    await doc.close();
    doc.dispose();
  }
}

class _OfflineRpc implements EditorRpc {
  @override
  Future<T> rpc<T>(Future<T> Function(Session session) body) =>
      throw StateError('rpc');

  @override
  Stream<DocEvent> get docEvents => const Stream.empty();

  @override
  Stream<void> get reconnected => const Stream.empty();

  @override
  Future<JsonObject> call(String method, JsonObject params) =>
      throw StateError(method);
}
