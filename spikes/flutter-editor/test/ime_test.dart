// ignore_for_file: deprecated_member_use
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_editor_spike/src/decorations.dart';
import 'package:krill_editor_spike/src/ime.dart';
import 'package:re_editor/re_editor.dart';

// re_editor caches the platform in a lazy global, so every widget test runs
// as macOS from the first build on.
final macOS = TargetPlatformVariant.only(TargetPlatform.macOS);

void main() {
  late CapturingInputControl control;
  late MacImeSimulator ime;
  late CodeLineEditingController c;
  final steps = <Map<String, Object?>>[];

  Future<void> start(WidgetTester tester, String text, CodeLineSelection sel) async {
    control = CapturingInputControl();
    ime = MacImeSimulator(control);
    TextInput.setInputControl(control);
    addTearDown(TextInput.restorePlatformInputControl);
    c = CodeLineEditingController(
      codeLines: CodeLines.fromText(text),
      spanBuilder: decorationSpanBuilder(diagnostics: () => const [], controller: () => c),
    );
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: CodeEditor(controller: c, autofocus: true))));
    await tester.pumpAndSettle();
    c.selection = sel;
    await tester.pump();
    expect(control.client, isNotNull, reason: 'editor must attach a text input client');
  }

  Future<void> step(WidgetTester tester, String label, void Function() call, int line) async {
    call();
    await tester.pump();
    steps.add({
      'step': label,
      'text': c.codeLines[line].text,
      'composing': [c.composing.start, c.composing.end],
    });
  }

  // Unmount and drain re_editor's cursor-blink and autocomplete timers.
  Future<void> finish(WidgetTester tester) async {
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(seconds: 1));
  }

  tearDownAll(() => debugPrint('IME_STEPS ${jsonEncode(steps)}'));

  testWidgets('ㅎ→하→한 is shown in place and commits once', (tester) async {
    await start(tester, '', const CodeLineSelection.collapsed(index: 0, offset: 0));
    for (final s in ['ㅎ', '하', '한']) {
      await step(tester, 'mark $s', () => ime.setMarkedText(s), 0);
      expect(c.codeLines[0].text, s);
      expect(c.isComposing, isTrue);
      expect(c.composing, const TextRange(start: 0, end: 1));
    }
    await step(tester, 'insert 한', () => ime.insertText('한'), 0);
    expect(c.codeLines[0].text, '한');
    expect(c.isComposing, isFalse);
    await finish(tester);
  }, variant: macOS);

  testWidgets('continuous sentence 한글 입력 테스트 keeps every syllable', (tester) async {
    await start(tester, '', const CodeLineSelection.collapsed(index: 0, offset: 0));
    for (final (key, call) in koreanSentenceScript()) {
      await step(tester, 'key $key', () => call(ime), 0);
    }
    expect(c.codeLines[0].text, '한글 입력 테스트 ');
    expect(c.isComposing, isFalse);
    await finish(tester);
  }, variant: macOS);

  testWidgets('backspace cancels composing 가 without leaving jamo', (tester) async {
    await start(tester, 'let a = 1;', const CodeLineSelection.collapsed(index: 0, offset: 10));
    await step(tester, 'mark 가', () => ime.setMarkedText('가'), 0);
    expect(c.codeLines[0].text, 'let a = 1;가');
    // The hardware Backspace reaches the framework first on macOS. re_editor
    // must not consume it while composing, so the input method gets it.
    final handled = await tester.sendKeyEvent(LogicalKeyboardKey.backspace);
    expect(handled, isFalse);
    expect(c.codeLines[0].text, 'let a = 1;가');
    await step(tester, 'mark ㄱ', () => ime.setMarkedText('ㄱ'), 0);
    await step(tester, 'mark (empty)', () => ime.setMarkedText(''), 0);
    expect(c.codeLines[0].text, 'let a = 1;');
    expect(c.isComposing, isFalse);
    await step(tester, 'insert a,b,c', () {
      ime.insertText('a');
      ime.insertText('b');
      ime.insertText('c');
    }, 0);
    expect(c.codeLines[0].text, 'let a = 1;abc');
    await finish(tester);
  }, variant: macOS);

  testWidgets('composing inside a string literal keeps both quotes', (tester) async {
    await start(tester, 'let s = "";', const CodeLineSelection.collapsed(index: 0, offset: 9));
    await step(tester, 'mark 한', () => ime.setMarkedText('한'), 0);
    await step(tester, 'insert 한', () => ime.insertText('한'), 0);
    await step(tester, 'mark ㄱ→그→글', () {
      ime.setMarkedText('ㄱ');
      ime.setMarkedText('그');
      ime.setMarkedText('글');
    }, 0);
    await step(tester, 'unmark', ime.unmarkText, 0);
    expect(c.codeLines[0].text, 'let s = "한글";');
    expect(c.selection, const CodeLineSelection.collapsed(index: 0, offset: 11));
    await finish(tester);
  }, variant: macOS);

  testWidgets('re_editor alone does not underline composing text', (tester) async {
    control = CapturingInputControl();
    ime = MacImeSimulator(control);
    TextInput.setInputControl(control);
    addTearDown(TextInput.restorePlatformInputControl);
    TextSpan? seen;
    c = CodeLineEditingController(
      codeLines: CodeLines.fromText(''),
      spanBuilder: ({required context, required index, required codeLine, required textSpan, required style}) {
        seen = textSpan;
        return textSpan;
      },
    );
    await tester.pumpWidget(MaterialApp(home: Scaffold(body: CodeEditor(controller: c, autofocus: true))));
    await tester.pumpAndSettle();
    ime.setMarkedText('한');
    await tester.pump();
    var underlined = false;
    seen!.visitChildren((span) {
      underlined |= span.style?.decoration == TextDecoration.underline;
      return true;
    });
    expect(underlined || seen!.style?.decoration == TextDecoration.underline, isFalse);
    await finish(tester);
  }, variant: macOS);
}
