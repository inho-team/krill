import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:flutter_test/flutter_test.dart';
import 'package:re_editor/re_editor.dart';

import 'ime_multi_test.dart' show startInput;
import 'support.dart';

Offset point(CodeEditorState state, int line, int offset) =>
    state.caretRect(CodeLinePosition(index: line, offset: offset))!.center;

Future<void> altTapAt(
  WidgetTester t,
  CodeEditorState state, {
  required int line,
  required int offset,
}) async {
  await t.sendKeyDownEvent(LogicalKeyboardKey.altLeft);
  try {
    await t.tapAt(point(state, line, offset), kind: PointerDeviceKind.mouse);
    await t.pump(Duration.zero);
  } finally {
    await t.sendKeyUpEvent(LogicalKeyboardKey.altLeft);
  }
}

void main() {
  testWidgets('alt_click_adds_and_removes_caret', (t) async {
    final c = mc('¦abc\ndef');
    final key = await pumpEditor(t, c);
    await altTapAt(t, key.currentState!, line: 1, offset: 2);
    expect(marked(c), '|abc\nde¦f');
    await altTapAt(t, key.currentState!, line: 1, offset: 2);
    expect(marked(c), '¦abc\ndef');
  }, variant: macOS);

  testWidgets('plain_click_collapses_to_single', (t) async {
    final c = mc('|abc\nde¦f');
    final key = await pumpEditor(t, c);
    await t.tapAt(
      point(key.currentState!, 1, 2),
      kind: PointerDeviceKind.mouse,
    );
    await t.pump(Duration.zero);
    expect(marked(c), 'abc\nde¦f');
  }, variant: macOS);

  testWidgets('alt_drag_column_selection_with_short_lines', (t) async {
    final c = mc('¦abcd\na\nab\nabcd');
    final key = await pumpEditor(t, c);
    final from = point(key.currentState!, 0, 1);
    final to = point(key.currentState!, 3, 3);
    await t.sendKeyDownEvent(LogicalKeyboardKey.altLeft);
    try {
      await t.timedDragFrom(from, to - from, const Duration(milliseconds: 200));
    } finally {
      await t.sendKeyUpEvent(LogicalKeyboardKey.altLeft);
    }
    await t.pump(const Duration(milliseconds: 150));
    expect(marked(c), 'a«bc»d\na|\na«b»\na⟪bc⟫d');
  }, variant: macOS);

  testWidgets('alt_click_ignored_while_composing', (t) async {
    final c = mc('a|bc\nd¦ef');
    final ime = await startInput(t, c);
    ime.setMarkedText('ㅎ');
    await t.pump(Duration.zero);
    final editor = t.state<CodeEditorState>(find.byType(CodeEditor));
    final before = c.selections;
    await altTapAt(t, editor, line: 0, offset: 2);
    expect(c.selections, before);
    expect(c.isComposing, isTrue);
    ime.cancel();
    await t.pump(const Duration(milliseconds: 100));
  }, variant: macOS);
}
