import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import 'support.dart';

RenderObject fieldRender(WidgetTester t) => t.renderObject(
  find.byWidgetPredicate(
    (widget) => widget.runtimeType.toString() == '_CodeField',
  ),
);

void main() {
  testWidgets('unwrapped lines reuse layouts for unchanged syntax variants', (
    t,
  ) async {
    final lines = [
      for (var i = 0; i < 23; i++) ...['fn line$i', 'fn line$i'],
    ];
    final c = mc(lines.join('\n'));
    final key = GlobalKey<CodeEditorState>();
    final scroll = CodeScrollController();
    late CodeIndicatorValueNotifier rendered;
    var alternate = false;
    await t.pumpWidget(
      MaterialApp(
        home: CodeEditor(
          key: key,
          controller: c,
          scrollController: scroll,
          wordWrap: false,
          indicatorBuilder: (context, editing, chunks, notifier) {
            rendered = notifier;
            return const SizedBox.shrink();
          },
          spanBuilder:
              ({
                required context,
                required index,
                required codeLine,
                required textSpan,
                required style,
              }) => index.isOdd != alternate
              ? TextSpan(
                  style: style,
                  children: [
                    const TextSpan(
                      text: 'fn',
                      style: TextStyle(color: Color(0xFF2277FF)),
                    ),
                    TextSpan(text: codeLine.text.substring(2)),
                  ],
                )
              : textSpan,
        ),
      ),
    );
    final before = rendered.value!.paragraphs;
    final initialWidth = scroll.horizontalScroller.position.maxScrollExtent;
    final samples = <int>[];
    for (var i = 0; i < 25; i++) {
      alternate = !alternate;
      final watch = Stopwatch()..start();
      key.currentState!.refreshSpans();
      watch.stop();
      if (i >= 4) samples.add(watch.elapsedMicroseconds);
    }
    alternate = false;
    key.currentState!.refreshSpans();
    samples.sort();
    // Keep the timing observational. The identity checks detect relayout.
    // ignore: avoid_print
    print('Unwrapped refresh median: ${samples[samples.length ~/ 2]} µs');

    c.setSelections([caret(0, 3), caret(1, 3)], primaryIndex: 1);
    c.replaceSelection(List.filled(120, 'w').join());
    await t.pump();
    final after = rendered.value!.paragraphs;
    expect(c.codeLines[0].text, startsWith('fn www'));
    expect(c.selections.items, [caret(0, 123), caret(1, 123)]);
    expect(after[0].paragraph, isNot(same(before[0].paragraph)));
    expect(after[1].paragraph, isNot(same(before[1].paragraph)));
    for (var i = 2; i < after.length; i++) {
      expect(after[i].paragraph, same(before[i].paragraph));
      expect(after[i].offset.dy, before[i].offset.dy);
      expect(
        after[i].paragraph.getSpanForPosition(const TextPosition(offset: 0)),
        before[i].paragraph.getSpanForPosition(const TextPosition(offset: 0)),
      );
    }
    expect(
      scroll.horizontalScroller.position.maxScrollExtent,
      greaterThan(initialWidth),
    );
    c.undo();
    await t.pump(const Duration(milliseconds: 10));
    expect(scroll.horizontalScroller.position.maxScrollExtent, initialWidth);
  }, variant: macOS);

  testWidgets('three_carets_painted', (t) async {
    await pumpEditor(t, mc('ab|c\nd¦ef\n|g'));
    final rects = debugCodeFieldCaretRects(fieldRender(t));
    expect(rects, hasLength(3));
    expect(rects.map((r) => r.top).toSet(), hasLength(3));
  }, variant: macOS);

  testWidgets('carets_drawn_with_selections_when_multiple', (t) async {
    await pumpEditor(t, mc('«ab»\n⟪cd⟫'));
    expect(debugCodeFieldCaretRects(fieldRender(t)), hasLength(2));
    expect(debugCodeFieldSelectionRects(fieldRender(t)), hasLength(2));
  }, variant: macOS);

  testWidgets('single_selection_hides_caret_like_upstream', (t) async {
    await pumpEditor(t, mc('⟪ab⟫'));
    expect(debugCodeFieldCaretRects(fieldRender(t)), isEmpty);
    expect(debugCodeFieldSelectionRects(fieldRender(t)), hasLength(1));
  }, variant: macOS);

  testWidgets('paints_only_visible_selections', (t) async {
    final c = mc(List.filled(10000, 'xx').join('\n'));
    c.setSelections([for (var i = 0; i < 10000; i += 10) sel(i, 0, i, 1)]);
    await pumpEditor(t, c, size: const Size(800, 600));
    final render = fieldRender(t);
    expect(
      debugCodeFieldLastPaintedSelectionCount(render),
      inInclusiveRange(1, 10),
    );
    expect(debugCodeFieldSelectionRects(render).length, lessThanOrEqualTo(10));
  }, variant: macOS);

  testWidgets('multiple_carets_share_the_idle_blink_timer', (t) async {
    await pumpEditor(t, mc('a|b\nc¦d'));
    final render = fieldRender(t);
    expect(debugCodeFieldCaretRects(render), hasLength(2));
    await t.pump(const Duration(milliseconds: 500));
    expect(debugCodeFieldCaretRects(render), isEmpty);
    await t.pump(const Duration(seconds: 5));
    expect(debugCodeFieldCaretRects(render), hasLength(2));
    await t.pump(const Duration(seconds: 1));
    expect(debugCodeFieldCaretRects(render), hasLength(2));
    await t.sendKeyEvent(LogicalKeyboardKey.arrowRight);
    await t.pump();
    expect(debugCodeFieldCaretRects(render), hasLength(2));
    await t.pump(const Duration(milliseconds: 500));
    expect(debugCodeFieldCaretRects(render), isEmpty);
  }, variant: macOS);
}
