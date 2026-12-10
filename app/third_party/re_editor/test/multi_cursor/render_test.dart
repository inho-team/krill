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
