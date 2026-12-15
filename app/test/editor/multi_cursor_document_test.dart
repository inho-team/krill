import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/editor_view.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/editor/syntax.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/doc.dart' show HolderView;
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import 'document_test.dart' show FakeEditorRpc, other, path;
import 'support/mac_ime_simulator.dart';

const _mac = TargetPlatformVariant({TargetPlatform.macOS});
const _original = 'a\nb\nc';
const _canonical = '/project/canonical.rs';

class _Rpc extends FakeEditorRpc {
  Completer<void>? holdChange;
  bool large = false;

  @override
  Future<JsonObject> call(String method, JsonObject params) async {
    final reply = await super.call(method, params);
    if (method == 'doc.open' && large) return {...reply, 'read_only': true};
    if (method == 'doc.change' && holdChange != null) {
      final hold = holdChange!;
      holdChange = null;
      await hold.future;
    }
    return reply;
  }

  List<List<Change>> get changes => [
    for (final request in called('doc.change'))
      (request['changes'] as List)
          .cast<JsonObject>()
          .map(Change.fromJson)
          .toList(),
  ];
}

class _Highlighter implements SyntaxHighlighter {
  final edits = <List<Change>>[];
  var version = 0;

  @override
  void edit(List<Change> changes, int version) {
    edits.add(changes);
    this.version = version;
  }

  @override
  Future<SpansResult> spans(int seq, int first, int last) async =>
      SpansResult(seq, version, []);

  @override
  void dispose() {}
}

CodeLineSelection _caret(int line, int offset) =>
    CodeLineSelection.collapsed(index: line, offset: offset);

Future<(EditorDocument, _Rpc, _Highlighter)> _open(
  WidgetTester tester,
  String text, {
  HolderView? lease,
  bool large = false,
}) async {
  final rpc = _Rpc()
    ..text = text
    ..lease = lease
    ..canonicalPath = _canonical
    ..large = large;
  final highlighter = _Highlighter();
  final doc = EditorDocument(
    path: path,
    rpc: rpc,
    syntax: (_, _) async => highlighter,
  );
  await tester.runAsync(doc.open);
  addTearDown(() async {
    await doc.close();
    doc.dispose();
    await rpc.events.close();
    await rpc.reconnects.close();
  });
  return (doc, rpc, highlighter);
}

void _setCarets(EditorDocument doc, int count) => doc.controller.setSelections([
  for (var i = 0; i < count; i++) _caret(i, 1),
], primaryIndex: count - 1);

String _applySequentially(String text, List<Change> changes) {
  for (final change in changes) {
    final range = change.range;
    if (range == null) {
      text = change.text;
      continue;
    }
    final lines = text.split('\n');
    int offset(Pos point) => lines
        .take(point.line)
        .fold<int>(point.character, (n, line) => n + line.length + 1);
    text = text.replaceRange(
      offset(range.start),
      offset(range.end),
      change.text,
    );
  }
  return text;
}

Future<CodeEditorState> _mount(WidgetTester tester, EditorDocument doc) async {
  final key = GlobalKey<CodeEditorState>();
  await tester.pumpWidget(
    MaterialApp(
      localizationsDelegates: appLocalizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: Scaffold(
        body: EditorView(doc: doc, editorKey: key),
      ),
    ),
  );
  await tester.pump(Duration.zero);
  final state = key.currentState!;
  await tester.tapAt(
    state.caretRect(const CodeLinePosition(index: 0, offset: 0))!.center,
  );
  await tester.pump(Duration.zero);
  return state;
}

Future<void> _chord(
  WidgetTester tester,
  LogicalKeyboardKey modifier,
  LogicalKeyboardKey key,
) async {
  await tester.sendKeyDownEvent(modifier);
  try {
    await tester.sendKeyEvent(key);
  } finally {
    await tester.sendKeyUpEvent(modifier);
  }
  await tester.pump(Duration.zero);
}

void main() {
  testWidgets('multi_cursor_edit_sends_one_doc_change', (t) async {
    final (doc, rpc, _) = await _open(t, _original);
    _setCarets(doc, 3);
    doc.controller.replaceSelection('!');
    await t.pump(Duration.zero);
    expect(rpc.called('doc.change').single['path'], _canonical);
    final changes = rpc.changes.single;
    expect(
      changes.map(
        (change) => (change.range!.start.line, change.range!.start.character),
      ),
      [(2, 1), (1, 1), (0, 1)],
    );
    expect(_applySequentially(_original, changes), doc.controller.text);
  });

  testWidgets('multi_cursor_edit_calls_highlighter_edit_once', (t) async {
    final (doc, _, parser) = await _open(t, _original);
    _setCarets(doc, 3);
    doc.controller.replaceSelection('!');
    await t.pump(Duration.zero);
    expect(parser.edits.single, hasLength(3));
  });

  testWidgets('batches_coalesce_sequentially_while_in_flight', (t) async {
    final (doc, rpc, _) = await _open(t, _original);
    final first = Completer<void>();
    addTearDown(() {
      if (!first.isCompleted) first.complete();
    });
    rpc.holdChange = first;
    _setCarets(doc, 2);
    doc.controller.replaceSelection('!');
    await t.pump(Duration.zero);
    final afterFirst = doc.controller.text;
    doc.controller.replaceSelection('x');
    doc.controller.replaceSelection('y');
    await t.pump(Duration.zero);
    expect(rpc.changes, hasLength(1));
    first.complete();
    await t.pump(Duration.zero);
    expect(rpc.changes, hasLength(2));
    expect(rpc.changes.last.map((change) => change.text), ['x', 'x', 'y', 'y']);
    expect(
      _applySequentially(afterFirst, rpc.changes.last),
      doc.controller.text,
    );
  });

  testWidgets('undo_sends_inverse_as_one_doc_change', (t) async {
    final (doc, rpc, parser) = await _open(t, _original);
    _setCarets(doc, 3);
    doc.controller.replaceSelection('한');
    await t.pump(Duration.zero);
    final changed = doc.controller.text;
    doc.controller.undo();
    await t.pump(Duration.zero);
    expect(rpc.changes, hasLength(2));
    expect(parser.edits, hasLength(2));
    expect(rpc.changes.last, hasLength(3));
    expect(_applySequentially(changed, rpc.changes.last), _original);
  });

  testWidgets('remote_changes_keep_secondary_carets', (t) async {
    final (doc, rpc, _) = await _open(t, _original, lease: other);
    _setCarets(doc, 3);
    doc.applyEvent(
      const DocEvent(
        path: _canonical,
        kind: DocEventKind.changed,
        version: 2,
        dirty: true,
        changes: [Change(range: DocRange(Pos(0, 0), Pos(0, 0)), text: 'xx')],
      ),
    );
    expect(doc.controller.selections.items, [
      _caret(0, 3),
      _caret(1, 1),
      _caret(2, 1),
    ]);
    expect(rpc.changes, isEmpty);
  });

  testWidgets('remote_full_replacement_keeps_only_the_primary', (t) async {
    final (doc, rpc, _) = await _open(t, _original, lease: other);
    _setCarets(doc, 3);
    doc.applyEvent(
      const DocEvent(
        path: _canonical,
        kind: DocEventKind.changed,
        version: 2,
        dirty: true,
        changes: [Change(text: 'd\ne\nf')],
      ),
    );
    expect(doc.controller.selections.items, [_caret(2, 1)]);
    expect(rpc.changes, isEmpty);
  });

  testWidgets('completion_accept_applies_to_primary_only', (t) async {
    final (doc, rpc, _) = await _open(t, _original);
    _setCarets(doc, 3);
    doc.controller.applyLocalEdits(
      [const CodeTextEdit(2, 0, 2, 1, 'complete')],
      caretAfter: (line: 2, character: 8),
    );
    await t.pump(Duration.zero);
    expect(doc.controller.text, 'a\nb\ncomplete');
    expect(doc.controller.selections.items, [
      _caret(0, 1),
      _caret(1, 1),
      _caret(2, 8),
    ]);
    expect(rpc.changes.single, hasLength(1));
  });

  for (final large in [false, true]) {
    testWidgets(
      large
          ? 'large_document_allows_selection_blocks_edit'
          : 'read_only_allows_selection_blocks_edit',
      (t) async {
        final source = large ? 'ab ab\n${'x\n' * 50000}' : 'ab ab';
        final (doc, rpc, parser) = await _open(
          t,
          source,
          lease: large ? null : other,
          large: large,
        );
        final input = CapturingInputControl();
        TextInput.setInputControl(input);
        addTearDown(TextInput.restorePlatformInputControl);
        final state = await _mount(t, doc);
        await _chord(t, LogicalKeyboardKey.metaLeft, LogicalKeyboardKey.keyD);
        expect(doc.controller.selectedText, 'ab');
        await t.sendKeyDownEvent(LogicalKeyboardKey.altLeft);
        await t.tapAt(
          state.caretRect(const CodeLinePosition(index: 0, offset: 4))!.center,
        );
        await t.sendKeyUpEvent(LogicalKeyboardKey.altLeft);
        await t.pump(Duration.zero);
        expect(doc.controller.selections.items, hasLength(2));
        expect(input.client, isNull);
        await t.sendKeyEvent(LogicalKeyboardKey.keyZ);
        await _chord(t, LogicalKeyboardKey.metaLeft, LogicalKeyboardKey.keyV);
        expect(doc.controller.text, source);
        expect(rpc.changes, isEmpty);
        expect(parser.edits, isEmpty);
        await t.pumpWidget(const SizedBox());
      },
      variant: _mac,
    );
  }

  testWidgets('korean_commit_sends_only_final_syllable_in_one_batch', (
    t,
  ) async {
    final (doc, rpc, parser) = await _open(t, _original);
    final input = CapturingInputControl();
    TextInput.setInputControl(input);
    addTearDown(TextInput.restorePlatformInputControl);
    await _mount(t, doc);
    _setCarets(doc, 3);
    final ime = MacImeSimulator(input);
    ime.setMarkedText('ㄱ');
    ime.cancel();
    expect(doc.controller.text, _original);
    expect(rpc.changes, isEmpty);
    expect(parser.edits, isEmpty);
    ime.setMarkedText('ㅎ');
    ime.setMarkedText('하');
    expect(rpc.changes, isEmpty);
    expect(parser.edits, isEmpty);
    ime.insertText('한');
    await t.pump(const Duration(milliseconds: 100));
    expect(rpc.changes.single.map((change) => change.text), ['한', '한', '한']);
    expect(parser.edits.single, hasLength(3));
    expect(
      _applySequentially(_original, rpc.changes.single),
      doc.controller.text,
    );
    await t.pumpWidget(const SizedBox());
  }, variant: _mac);
}
