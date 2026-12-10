import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/diff_view.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import 'document_test.dart' show FakeEditorRpc, path;

void main() {
  testWidgets('editing_right_side_keeps_alignment_and_text', (tester) async {
    final rpc = FakeEditorRpc()..text = 'a\nc\nd';
    final doc = EditorDocument(path: path, rpc: rpc);
    await tester.runAsync(doc.open);
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: DiffView(
            right: doc,
            base: 'a\nb\nc\nd',
            mode: DiffMode.sideBySide,
          ),
        ),
      ),
    );
    await tester.pump();
    final editors = find.byType(CodeEditor);
    expect(editors, findsNWidgets(2));
    expect(tester.widget<CodeEditor>(editors.last).gaps!.rowsBefore, {1: 1});
    doc.controller.selection = const CodeLineSelection.collapsed(
      index: 1,
      offset: 0,
    );
    doc.controller.replaceSelection('x\ny\n');
    await tester.pump(const Duration(milliseconds: 350));
    await tester.pump();
    expect(doc.controller.text, 'a\nx\ny\nc\nd');
    expect(tester.widget<CodeEditor>(editors.first).gaps!.rowsBefore, {2: 1});
    expect(tester.widget<CodeEditor>(editors.last).gaps!.rowsBefore, isEmpty);
    expect(rpc.called('doc.change'), hasLength(1));
    await tester.pumpWidget(const SizedBox());
    await tester.runAsync(doc.close);
    doc.dispose();
  }, variant: const TargetPlatformVariant({TargetPlatform.macOS}));
}
