import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

const _mac = TargetPlatformVariant({TargetPlatform.macOS});

Future<void> _pump(WidgetTester tester, CodeEditor editor) async {
  await tester.pumpWidget(
    MaterialApp(
      home: Align(
        alignment: Alignment.topLeft,
        child: SizedBox(width: 400, height: 200, child: editor),
      ),
    ),
  );
  await tester.pump();
}

void main() {
  testWidgets('p6_position_roundtrip_and_visible_lines_follow_scroll', (
    tester,
  ) async {
    final key = GlobalKey<CodeEditorState>();
    final scroll = CodeScrollController();
    final controller = CodeLineEditingController.fromText(
      List.generate(150, (i) => 'item_$i = $i').join('\n'),
    );
    await _pump(
      tester,
      CodeEditor(key: key, controller: controller, scrollController: scroll),
    );
    final editor = key.currentState!;
    const pos = CodeLinePosition(index: 7, offset: 4);
    final at = editor.positionAt(editor.caretRect(pos)!.center)!;
    expect((at.index, at.offset), (7, 4));
    final lineHeight = editor.caretRect(pos)!.height;
    scroll.verticalScroller.jumpTo(100 * lineHeight);
    await tester.pump();
    expect(editor.visibleLines!.$1, 100);
    expect(editor.visibleLinesListenable.value, editor.visibleLines);
  }, variant: _mac);

  testWidgets('gaps_are_not_text_and_not_caret_targets', (tester) async {
    final key = GlobalKey<CodeEditorState>();
    final scroll = CodeScrollController();
    final rows = <int>[];
    final gaps = CodeLineGaps()
      ..paint = (canvas, rect, line, row) => rows.add(row);
    final content = List.generate(40, (i) => 'Line $i').join('\n');
    final controller = CodeLineEditingController.fromText(content);
    await _pump(
      tester,
      CodeEditor(
        key: key,
        controller: controller,
        scrollController: scroll,
        wordWrap: false,
        gaps: gaps,
      ),
    );
    final editor = key.currentState!;
    final first = editor.caretRect(
      const CodeLinePosition(index: 0, offset: 0),
    )!;
    final normalHeight = scroll.verticalScroller.position.maxScrollExtent;
    gaps.rowsBefore = {1: 3};
    await tester.pump();
    expect(rows, [0, 1, 2]);
    final gap = first.center + Offset(0, 2 * first.height);
    final target = editor.positionAt(gap)!;
    expect([(0, 6), (1, 0)], contains((target.index, target.offset)));
      await tester.tapAt(gap);
      await tester.pump(Duration.zero);
    expect(controller.selection.extentIndex, target.index);
    expect(controller.text, content);
    controller.selectAll();
    expect(controller.selectedText, content);
    expect(
      scroll.verticalScroller.position.maxScrollExtent,
      closeTo(normalHeight + 3 * first.height, .01),
    );
  }, variant: _mac);

  testWidgets('p7_line_background_painted_full_width', (tester) async {
    const color = Color(0xff329b75);
    await _pump(
      tester,
      CodeEditor(
        lineBackground: (line) => line == 2 ? color : null,
        controller: CodeLineEditingController.fromText('a\nb\nc'),
      ),
    );
    final field = find.byWidgetPredicate(
      (widget) => widget.runtimeType.toString() == '_CodeField',
    );
    expect(field, paints..rect(color: color));
  }, variant: _mac);

  testWidgets('folded_diff_gaps_follow_document_lines', (tester) async {
    final key = GlobalKey<CodeEditorState>();
    final controller = CodeLineEditingController.fromText('0\n1\n2\n3\n4\n5');
    final painted = <int>[];
    final gaps = CodeLineGaps()
      ..rowsBefore = {2: 1, 4: 2, 6: 1}
      ..paint = (_, _, line, _) => painted.add(line);
    controller.collapseChunk(1, 4);
    await _pump(
      tester,
      CodeEditor(key: key, controller: controller, gaps: gaps, wordWrap: false),
    );
    final editor = key.currentState!;
    const header = CodeLinePosition(index: 1, offset: 0);
    const afterFold = CodeLinePosition(index: 2, offset: 0);
    final before = editor.caretRect(header)!;
    final after = editor.caretRect(afterFold)!;
    expect(after.top - before.top, closeTo(3 * before.height, 0.01));
    expect(painted.toSet(), {4, 6});
    expect(
      painted.where((line) => line == 4),
      hasLength(2 * painted.where((line) => line == 6).length),
    );
    final hit = editor.positionAt(after.center - Offset(0, before.height))!;
    expect((hit.index, hit.offset), (2, 0));
    await tester.pumpWidget(const SizedBox());
    controller.dispose();
    gaps.dispose();
  }, variant: _mac);
}
