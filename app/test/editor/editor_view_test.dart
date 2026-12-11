import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/editor_tabs.dart';
import 'package:krill_app/editor/desktop/editor_view.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/editor/registry.dart';
import 'package:krill_app/editor/syntax.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/protocol.dart' show RpcFailure;
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import 'document_test.dart' show FakeEditorRpc, other, path;
import 'syntax_test.dart' show HighlightFake;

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
  testWidgets('syntax_update_repaints_both_views_of_shared_document', (
    tester,
  ) async {
    final highlight = HighlightFake();
    final doc = EditorDocument(
      path: path,
      rpc: FakeEditorRpc(),
      syntax: (_, _) async => highlight,
    );
    await tester.runAsync(doc.open);
    final styled = [0, 0];
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: Row(
            children: [
              for (var pane = 0; pane < 2; pane++)
                Expanded(child: _countingView(doc, styled, pane)),
            ],
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    final request = highlight.requests.last;
    request.$4.complete(
      SpansResult(request.$1, 0, const [
        LineSpans(0, [SyntaxSpan(0, 1, 'keyword')]),
      ]),
    );
    await tester.pump();
    expect(styled, everyElement(greaterThan(0)));
    await tester.pumpWidget(const SizedBox());
    await tester.runAsync(doc.close);
    doc.dispose();
  }, variant: _mac);

  testWidgets('full_snapshot_keeps_controller_undo_fold_and_scroll', (
    tester,
  ) async {
    final lines = List.generate(100, (line) => 'line $line');
    final rpc = FakeEditorRpc()..text = lines.join('\n');
    final doc = EditorDocument(path: path, rpc: rpc);
    await tester.runAsync(doc.open);
    final scroll = CodeScrollController();
    await _pump(tester, EditorView(doc: doc, scrollController: scroll));
    final controller = doc.controller;
    controller.replaceSelection('local ');
    await tester.pump();
    controller.collapseChunk(2, 6);
    await tester.pump();
    expect(doc.displayLineOf(4), 2);
    scroll.verticalScroller.jumpTo(500);
    await tester.pump();
    final offset = scroll.verticalScroller.offset;
    expect(offset, greaterThan(0));

    lines[0] = 'local line 0';
    lines[99] = 'remote last line';
    doc.applyEvent(
      DocEvent(
        path: path,
        kind: DocEventKind.changed,
        version: doc.version + 1,
        dirty: false,
        diskHash: 'new',
        changes: [Change(text: lines.join('\r\n'))],
      ),
    );
    await tester.pump();

    expect(doc.controller, same(controller));
    expect(doc.displayLineOf(4), 2);
    expect(scroll.verticalScroller.offset, offset);
    expect(controller.text, lines.join('\r\n'));
    controller.undo();
    lines[0] = 'line 0';
    expect(controller.text, lines.join('\r\n'));
    controller.redo();
    lines[0] = 'local line 0';
    expect(controller.text, lines.join('\r\n'));
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(milliseconds: 10));
    scroll.dispose();
    await tester.runAsync(doc.close);
    doc.dispose();
  }, variant: _mac);

  testWidgets('reconnected_view_loads_workspace_edit_made_while_offline', (
    tester,
  ) async {
    final rpc = FakeEditorRpc();
    final doc = EditorDocument(path: path, rpc: rpc);
    await tester.runAsync(doc.open);
    await _pump(tester, EditorView(doc: doc));
    final editor = find.byType(CodeEditor);
    final controller = tester.widget<CodeEditor>(editor).controller!;
    expect(controller.text, 'abc');

    rpc.openError = const RpcFailure(-1, 'unavailable');
    rpc.text = 'workspace edit';
    rpc.version = 2;
    rpc.dirty = true;
    await tester.pump();
    expect(controller.text, 'abc');

    await tester.runAsync(() async {
      rpc.openError = null;
      rpc.reconnect(recoveredText: rpc.text, recoveredVersion: rpc.version);
      await Future<void>.delayed(Duration.zero);
    });
    await tester.pumpAndSettle();
    expect(rpc.called('doc.open'), hasLength(2));
    expect(tester.widget<CodeEditor>(editor).controller, same(controller));
    expect(controller.text, 'workspace edit');
    expect(doc.version, 2);
    expect(doc.dirty, isTrue);

    await tester.pumpWidget(const SizedBox());
    await tester.runAsync(doc.close);
    doc.dispose();
  }, variant: _mac);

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

  testWidgets('cmd_s_explains_why_composing_text_is_not_saved', (tester) async {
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
    await tester.pump();
    expect(find.text('Finish composing text before saving'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    focus.dispose();
    await tester.runAsync(doc.close);
    doc.dispose();
  }, variant: _mac);

  testWidgets('cmd_w_confirms_when_only_marked_text_is_unsaved', (
    tester,
  ) async {
    final rpc = FakeEditorRpc();
    final tabs = EditorTabs(registry: DocRegistry(rpc: rpc));
    await tester.runAsync(() => tabs.open('space', const FileTab(path)));
    final tab = tabs.activeTab('space')!;
    final doc = tab.doc!;
    int confirmations = 0;
    tabs.confirmClose = (_) async {
      confirmations++;
      return EditorCloseChoice.cancel;
    };
    await _pump(
      tester,
      EditorView(doc: doc, onClose: () => tabs.close('space', tab.id)),
    );
    doc.controller.value = CodeLineEditingValue(
      codeLines: CodeLines.fromText('ㅎabc'),
      selection: const CodeLineSelection.collapsed(index: 0, offset: 1),
      composing: const TextRange(start: 0, end: 1),
    );
    await tester.pump();
    expect(rpc.called('doc.change'), isEmpty);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyW);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
    expect(confirmations, 1);
    expect(tabs.activeTab('space'), tab);
    expect(doc.controller.text, 'ㅎabc');
    await tester.pumpWidget(const SizedBox());
    await tester.pump(const Duration(milliseconds: 10));
    tabs.dispose();
    await tester.pump();
  }, variant: _mac);
}

EditorView _countingView(EditorDocument doc, List<int> styled, int pane) =>
    EditorView(
      doc: doc,
      forceReadOnly: true,
      extra: (line) {
        if (doc.spanCache?.line(line)?.isNotEmpty == true) styled[pane]++;
        return const [];
      },
    );
