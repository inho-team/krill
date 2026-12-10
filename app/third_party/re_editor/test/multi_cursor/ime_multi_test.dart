import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:re_editor/re_editor.dart';

import 'mac_ime_simulator.dart';
import 'support.dart';

Future<MacImeSimulator> startInput(
  WidgetTester t,
  CodeLineEditingController c,
) async {
  final control = CapturingInputControl();
  TextInput.setInputControl(control);
  addTearDown(TextInput.restorePlatformInputControl);
  await pumpEditor(t, c);
  expect(control.client, isNotNull);
  return MacImeSimulator(control);
}

void main() {
  testWidgets('korean_composition_primary_only_then_replicated', (t) async {
    final c = mc('a|\nb¦');
    final ime = await startInput(t, c);
    for (final text in ['ㅎ', '하', '한']) {
      ime.setMarkedText(text);
      expect(c.text, 'a\nb$text');
      expect(c.hasMultipleSelections, isTrue);
    }
    ime.insertText('한');
    expect(c.text, 'a한\nb한');
    expect(applySequential('a\nb', c.lastEditBatch!.edits), c.text);
    for (final text in ['ㄱ', '그', '글']) {
      ime.setMarkedText(text);
    }
    ime.insertText('글');
    expect(marked(c), 'a한글|\nb한글¦');
    c.undo();
    expect(marked(c), 'a|\nb¦');
    expect(applySequential('a한글\nb한글', c.lastEditBatch!.edits), c.text);
    await t.pump(const Duration(milliseconds: 100));
  }, variant: macOS);

  testWidgets('korean_backspace_cancel_leaves_no_jamo_anywhere', (t) async {
    final c = mc('x|\ny¦');
    final ime = await startInput(t, c);
    ime.setMarkedText('가');
    expect(await t.sendKeyEvent(LogicalKeyboardKey.backspace), isFalse);
    ime.setMarkedText('ㄱ');
    ime.setMarkedText('');
    ime.unmarkText();
    expect(marked(c), 'x|\ny¦');
    expect(c.canUndo, isFalse);
    await t.pump(const Duration(milliseconds: 100));
  }, variant: macOS);

  testWidgets('korean_batchim_moves_to_next_syllable', (t) async {
    final c = mc('a| b¦');
    final ime = await startInput(t, c);
    for (final text in ['ㅌ', '테', '텟']) {
      ime.setMarkedText(text);
    }
    ime.insertText('테');
    ime.setMarkedText('스');
    expect(c.text, 'a테 b테스');
    ime.unmarkText();
    expect(marked(c), 'a테스| b테스¦');
    await t.pump(const Duration(milliseconds: 100));
  }, variant: macOS);

  testWidgets('ascii_typing_replicates_and_autopairs', (t) async {
    final c = mc('f|\ng¦');
    final ime = await startInput(t, c);
    ime.insertText('(');
    expect(marked(c), 'f(|)\ng(¦)');
    ime.insertText('abc');
    expect(marked(c), 'f(abc|)\ng(abc¦)');
    await t.pump(const Duration(milliseconds: 100));
  }, variant: macOS);

  testWidgets('composition_replaces_secondary_selection_on_commit', (t) async {
    final c = mc('«xy»\nabc¦');
    final ime = await startInput(t, c);
    ime.setMarkedText('ㅎ');
    expect(marked(c), '«xy»\nabcㅎ¦');
    ime.insertText('한');
    expect(marked(c), '한|\nabc한¦');
    await t.pump(const Duration(milliseconds: 100));
  }, variant: macOS);

  testWidgets('single_cursor_ime_regressions_still_pass', (t) async {
    final c = mc('let s = "¦";');
    final ime = await startInput(t, c);
    ime.setMarkedText('ㅎ');
    ime.setMarkedText('하');
    expect(marked(c), 'let s = "하¦";');
    ime.cancel();
    expect(marked(c), 'let s = "¦";');
    koreanSentenceScript(ime);
    ime.insertText('abc');
    expect(marked(c), 'let s = "한글 입력abc¦";');
    await t.pump(const Duration(milliseconds: 100));
  }, variant: macOS);
}
