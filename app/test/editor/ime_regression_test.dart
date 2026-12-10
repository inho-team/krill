import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/diff_view.dart';
import 'package:krill_app/editor/desktop/editor_view.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/theme/tokens.dart';
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import 'document_test.dart' show FakeEditorRpc, path;
import 'support/mac_ime_simulator.dart';

const _mac = TargetPlatformVariant({TargetPlatform.macOS});
final _jamo = RegExp(r'[\u3131-\u318e]');

void main() {
  testWidgets('disposed editor releases its last input value', (tester) async {
    final controller = CodeLineEditingController.fromText('한글 입력');
    addTearDown(controller.dispose);
    final focus = FocusNode();
    addTearDown(focus.dispose);
    final control = CapturingInputControl();
    TextInput.setInputControl(control);
    addTearDown(TextInput.restorePlatformInputControl);
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: CodeEditor(controller: controller, focusNode: focus),
        ),
      ),
    );
    focus.requestFocus();
    await tester.pump();
    final client = control.client!;
    expect(client.currentTextEditingValue?.text, endsWith('한글 입력'));

    await tester.pumpWidget(const SizedBox());

    expect(control.client, isNull);
    expect(client.currentTextEditingValue, isNull);
  }, variant: _mac);

  final cases = <(String, bool, bool, String, void Function(MacImeSimulator))>[
    ('ime_compose_in_place', false, false, '한', (ime) => ime.insertText('한')),
    ('ime_commit_once', false, false, '가', (ime) => ime.insertText('가')),
    ('ime_sentence_no_jamo', false, false, '한글 입력', koreanSentenceScript),
    (
      'ime_backspace_cancel_leaves_nothing',
      false,
      false,
      '',
      (ime) => ime.cancel(),
    ),
    (
      'ime_abc_after_hangul',
      false,
      false,
      '가abc',
      (ime) {
        ime.insertText('가');
        ime.insertText('abc');
      },
    ),
    ('ime_inside_string_literal', true, false, '한글 입력', koreanSentenceScript),
    ('ime_in_diff_right_side', false, true, '한글 입력', koreanSentenceScript),
  ];
  for (final (name, inString, inDiff, expected, finish) in cases) {
    testWidgets(name, (tester) async {
      const literal = 'let s = "";';
      final rpc = FakeEditorRpc()..text = inString ? literal : '';
      final doc = EditorDocument(path: path, rpc: rpc);
      await tester.runAsync(doc.open);
      final control = CapturingInputControl();
      TextInput.setInputControl(control);
      addTearDown(TextInput.restorePlatformInputControl);
      final key = GlobalKey<CodeEditorState>();
      final child = inDiff
          ? DiffView(
              right: doc,
              base: 'base',
              mode: DiffMode.sideBySide,
              rightEditorKey: key,
            )
          : EditorView(doc: doc, editorKey: key);
      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: appLocalizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Scaffold(body: child),
        ),
      );
      await tester.pump();
      await tester.tap(find.byKey(key));
      await tester.pump(Duration.zero);
      if (inString) {
        doc.controller.selection = const CodeLineSelection.collapsed(
          index: 0,
          offset: 9,
        );
      }
      final ime = MacImeSimulator(control);
      ime.setMarkedText('ㅎ');
      ime.setMarkedText('하');
      await tester.pump(const Duration(milliseconds: 70));
      expect(doc.controller.isComposing, isTrue);
      expect(rpc.called('doc.change'), isEmpty);
      final field = find.descendant(
        of: find.byKey(key),
        matching: find.byWidgetPredicate(
          (w) => w.runtimeType.toString() == '_CodeField',
        ),
      );
      expect(
        field,
        paints
          ..line(color: KrillEditorColors.composingUnderline, strokeWidth: 2),
      );
      if (expected.startsWith('한글')) ime.cancel();
      finish(ime);
      await tester.pump(const Duration(milliseconds: 400));
      expect(doc.controller.text, inString ? 'let s = "$expected";' : expected);
      final changes = rpc
          .called('doc.change')
          .expand((request) => (request['changes'] as List).cast<JsonObject>());
      expect(
        changes.any((change) => _jamo.hasMatch(change['text'] as String)),
        isFalse,
      );
      if (name == 'ime_commit_once') expect(changes, hasLength(1));
      if (expected.isEmpty) expect(changes, isEmpty);
      await tester.pumpWidget(const SizedBox());
      await tester.runAsync(doc.close);
      doc.dispose();
    }, variant: _mac);
  }
}
