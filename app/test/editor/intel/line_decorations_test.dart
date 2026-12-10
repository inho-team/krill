import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/decorations.dart';
import 'package:krill_app/editor/diagnostics.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/intel/intel_document.dart';
import 'package:krill_app/editor/intel/line_decorations.dart';
import 'package:krill_app/theme/tokens.dart';
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import '../document_test.dart' show FakeEditorRpc, path;
import '../fakes.dart';

void main() {
  late EditorDocument real;
  late FakeDiagnosticsBackend backend;
  late EditorDiagnostics diagnostics;
  late IntelDecorations decorations;

  setUp(() async {
    real = EditorDocument(
      path: path,
      rpc: FakeEditorRpc()
        ..text = [
          'let 한 = "😀x";',
          'word  other  extra',
          '2',
          '3',
          '4',
          '5',
          'target',
        ].join('\n'),
    );
    await real.open();
    backend = FakeDiagnosticsBackend()..publishedPath = path;
    diagnostics = EditorDiagnostics(backend);
    decorations = IntelDecorations(
      doc: EditorDocumentIntel(real, FakeIntelBridge()),
      diagnostics: diagnostics,
      syntax: KrillEditorColors.syntax.map(
        (k, c) => MapEntry(k, TextStyle(color: c)),
      ),
    );
  });

  tearDown(() async {
    decorations.dispose();
    diagnostics.dispose();
    await real.close();
    real.dispose();
  });

  void publish(List<fx.Diagnostic> items) {
    backend.byPath[path] = items;
    diagnostics.onLspEvent({'method': 'textDocument/publishDiagnostics'});
  }

  test('semantic_overrides_syntax_color_only_inside_range', () {
    decorations.setSemantic({
      1: [const fx.Span(start: 1, end: 3, kind: 'variable')],
    });
    final text = applyRangeStyles('word', const TextStyle(), [
      const RangeStyle(0, 4, TextStyle(color: KrillColors.feedbackError)),
      ...decorations.extraFor(1),
    ]);
    expect(text.children!.map((s) => (s as TextSpan).style?.color), [
      KrillColors.feedbackError,
      KrillEditorColors.syntax['variable'],
      KrillColors.feedbackError,
    ]);
  });

  test('underline_splits_tokens_at_arbitrary_columns_and_keeps_color', () {
    publish([fakeDiagnostic(1, 2, 1, 9)]);
    final text = applyRangeStyles('word  other  extra', const TextStyle(), [
      const RangeStyle(0, 4, TextStyle(color: KrillColors.textPrimary)),
      const RangeStyle(6, 11, TextStyle(color: KrillColors.textMuted)),
      ...decorations.extraFor(1),
    ]);
    final underlined = text.children!.cast<TextSpan>().where(
      (span) => span.style?.decoration == TextDecoration.underline,
    );
    expect(underlined.map((s) => (s.text, s.style!.color)), [
      ('rd', KrillColors.textPrimary),
      ('  ', null),
      ('oth', KrillColors.textMuted),
    ]);
  });

  test('underline_with_hangul_and_emoji_uses_utf16_columns', () {
    final line = real.controller.text.split('\n').first;
    final start = line.indexOf('😀');
    publish([fakeDiagnostic(0, start, 0, start + 2)]);
    final range = decorations.extraFor(0).single;
    expect(line.substring(range.start, range.end), '😀');
    publish([fakeDiagnostic(0, start - 1, 0, start + 1)]);
    expect(decorations.extraFor(0).single.end, start);
  });

  test('unnecessary_and_deprecated_tags_styled', () {
    publish([
      fakeDiagnostic(0, 0, 0, 3, tags: ['unnecessary', 'deprecated']),
    ]);
    final style = decorations.extraFor(0).single.style;
    expect(style.color, KrillColors.textMuted);
    expect(style.decoration!.contains(TextDecoration.lineThrough), isTrue);
  });

  test('diagnostics_change_notifies_without_text_change', () {
    var changes = 0;
    decorations.addListener(() => changes++);
    publish([fakeDiagnostic(0, 0, 0, 1)]);
    expect(changes, 1);
  });

  testWidgets('extra_uses_doc_lines_under_fold', (tester) async {
    real.controller.collapseChunk(2, 6);
    publish([fakeDiagnostic(6, 0, 6, 1)]);
    await tester.pumpWidget(const SizedBox());
    final builder = editorSpanBuilder(
      doc: real,
      cache: null,
      styles: {},
      extra: decorations.extraFor,
    );
    final result = builder(
      context: tester.element(find.byType(SizedBox)),
      index: 3,
      codeLine: const CodeLine('target'),
      textSpan: const TextSpan(text: 'target'),
      style: const TextStyle(),
    );
    expect(result.children!.cast<TextSpan>().first.text, 't');
  });
}
