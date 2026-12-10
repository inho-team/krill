import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/editor_view.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import 'document_test.dart' show FakeEditorRpc, other, path;

const _mac = TargetPlatformVariant({TargetPlatform.macOS});

Future<void> _pump(WidgetTester tester, EditorView editor) async {
  await tester.pumpWidget(
    MaterialApp(
      localizationsDelegates: appLocalizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: Scaffold(body: editor),
    ),
  );
  await tester.pump();
}

void main() {
  testWidgets('dirty_document_displays_disk_change_banner', (tester) async {
    final doc = EditorDocument(path: path, rpc: FakeEditorRpc());
    await tester.runAsync(doc.open);
    await _pump(tester, EditorView(doc: doc));
    doc.controller.replaceSelection('local');
    doc.applyEvent(
      const DocEvent(
        path: path,
        kind: DocEventKind.disk,
        version: 1,
        diskHash: 'external',
      ),
    );
    await tester.pump();
    expect(find.text('The file changed on disk'), findsOneWidget);
    expect(find.text('Compare with disk'), findsOneWidget);
    expect(doc.controller.text, 'localabc');
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(milliseconds: 10));
    await tester.runAsync(doc.close);
    doc.dispose();
  }, variant: _mac);
  testWidgets('read_only_banner_take_lease', (tester) async {
    final rpc = FakeEditorRpc()..lease = other;
    final doc = EditorDocument(path: path, rpc: rpc);
    await tester.runAsync(doc.open);
    await _pump(tester, EditorView(doc: doc));
    expect(find.text('Edit here'), findsOneWidget);
    await tester.tap(find.text('Edit here'));
    await tester.pump();
    expect(find.text('Edit here'), findsNothing);
    expect(doc.leasedByMe, isTrue);
    await tester.pumpWidget(const SizedBox());
    await tester.runAsync(doc.close);
    doc.dispose();
  }, variant: _mac);

  testWidgets('binary_shows_message_not_editor', (tester) async {
    final rpc = FakeEditorRpc()..binary = true;
    final doc = EditorDocument(path: path, rpc: rpc);
    await tester.runAsync(doc.open);
    await _pump(tester, EditorView(doc: doc));
    expect(find.byType(CodeEditor), findsNothing);
    expect(find.text('Binary files can’t be opened'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    await tester.runAsync(doc.close);
    doc.dispose();
  }, variant: _mac);

  testWidgets('cmd_s_does_not_save_while_composing', (tester) async {
    final doc = EditorDocument(path: path, rpc: FakeEditorRpc());
    await tester.runAsync(doc.open);
    var saves = 0;
    final focus = FocusNode();
    await _pump(
      tester,
      EditorView(doc: doc, onSave: () => saves++, focusNode: focus),
    );
    focus.requestFocus();
    await tester.pump();
    await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyS);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
    expect(saves, 1);
    doc.controller.composing = const TextRange(start: 0, end: 1);
    await tester.pump();
    await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyS);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
    expect(saves, 1);
    await tester.pumpWidget(const SizedBox());
    focus.dispose();
    await tester.runAsync(doc.close);
    doc.dispose();
  }, variant: _mac);
}
