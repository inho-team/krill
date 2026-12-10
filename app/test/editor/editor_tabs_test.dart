import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/editor_tabs.dart';
import 'package:krill_app/editor/document.dart' show OpenFailure;
import 'package:krill_app/editor/registry.dart';
import 'package:krill_app/model/protocol.dart';

import 'document_test.dart' show FakeEditorRpc, other, path;

void main() {
  test(
    'same_file_twice_activates_existing_and_split_shares_document',
    () async {
      final rpc = FakeEditorRpc();
      final tabs = EditorTabs(registry: DocRegistry(rpc: rpc));
      await tabs.open('space', const FileTab(path));
      await tabs.open('space', const FileTab(path), line: 40, character: 3);
      final tab = tabs.tabsOf('space').single;
      expect(tab.line, 40);
      expect(tab.character, 3);
      tabs.split('space', tab.id, SplitDir.row);
      expect(tab.root, isA<EditorBranch>());
      expect(rpc.called('doc.open'), hasLength(1));
      expect(rpc.called('layout.set'), isEmpty);
      await tabs.close('space', tab.id);
      tabs.dispose();
    },
  );

  test('opening_an_alias_reuses_the_existing_file_tab', () async {
    final rpc = FakeEditorRpc()..canonicalPath = path;
    final tabs = EditorTabs(registry: DocRegistry(rpc: rpc));
    addTearDown(tabs.dispose);
    await tabs.open('space', const FileTab(path));
    final original = tabs.activeTab('space')!;

    await tabs.open(
      'space',
      const FileTab('/alias/link.rs'),
      line: 40,
      character: 3,
    );

    expect(tabs.tabsOf('space'), [original]);
    expect(tabs.activeTab('space'), same(original));
    expect((original.line, original.character, original.reveal), (40, 3, 1));
    expect(await tabs.close('space', original.id), isTrue);
    expect(rpc.called('doc.close').single['path'], path);
  });

  test('opening_two_aliases_concurrently_keeps_one_file_tab', () async {
    final rpc = FakeEditorRpc()..canonicalPath = path;
    final tabs = EditorTabs(registry: DocRegistry(rpc: rpc));
    addTearDown(tabs.dispose);

    await Future.wait([
      tabs.open('space', const FileTab('/alias/link.rs')),
      tabs.open('space', const FileTab('/another/file.rs')),
    ]);

    final tab = tabs.tabsOf('space').single;
    expect(tab.id, 'editor-1');
    expect(tab.kind.path, path);
    expect(tabs.activeTab('space'), same(tab));
    expect(rpc.called('doc.close'), isEmpty);
    expect(await tabs.close('space', tab.id), isTrue);
    expect(rpc.called('doc.close').single['path'], path);
  });

  for (final activeId in ['editor-1', 'editor-2', 'editor-3']) {
    test('faster alias keeps the first tab with $activeId selected', () async {
      final rpc = FakeEditorRpc();
      final config = Completer<String?>();
      final tabs = EditorTabs(
        registry: DocRegistry(
          rpc: rpc,
          readConfig: (name) async =>
              name == '/project/.editorconfig' ? config.future : null,
        ),
      );
      addTearDown(tabs.dispose);
      await tabs.open('space', const FileTab('/other.rs'));
      rpc.canonicalPath = path;

      final first = tabs.open('space', const FileTab(path));
      final alias = tabs.open(
        'space',
        const FileTab('/alias/link.rs'),
        line: 40,
        character: 3,
      );
      expect(tabs.tabsOf('space').map((tab) => tab.id), [
        'editor-1',
        'editor-2',
        'editor-3',
      ]);
      tabs.activate('space', activeId);
      await alias;
      expect(rpc.called('doc.open').last['path'], '/alias/link.rs');
      config.complete(null);
      await first;

      final remaining = tabs.tabsOf('space');
      expect(remaining.map((tab) => tab.id), ['editor-1', 'editor-2']);
      expect(
        tabs.activeOf('space'),
        activeId == 'editor-1' ? activeId : 'editor-2',
      );
      final tab = remaining.last;
      expect(tab.kind.path, path);
      expect((tab.line, tab.character, tab.reveal), (40, 3, 1));
      expect(rpc.called('doc.close'), isEmpty);
      expect(await tabs.close('space', tab.id), isTrue);
      expect(rpc.called('doc.close').single['path'], path);
    });
  }

  test('opening an alias while confirming close leaves a new tab', () async {
    final rpc = FakeEditorRpc()..canonicalPath = path;
    final tabs = EditorTabs(registry: DocRegistry(rpc: rpc));
    addTearDown(tabs.dispose);
    await tabs.open('space', const FileTab(path));
    final original = tabs.activeTab('space')!;
    original.doc!.controller.replaceSelection('local');
    final confirming = Completer<void>();
    final choice = Completer<EditorCloseChoice>();
    tabs.confirmClose = (_) {
      confirming.complete();
      return choice.future;
    };
    final closing = tabs.close('space', original.id);
    await confirming.future;

    await tabs.open(
      'space',
      const FileTab('/alias/link.rs'),
      line: 40,
      character: 3,
    );
    choice.complete(EditorCloseChoice.discard);

    expect(await closing, isTrue);
    final tab = tabs.tabsOf('space').single;
    expect(tab.id, 'editor-2');
    expect(tabs.activeTab('space'), same(tab));
    expect(tab.kind.path, path);
    expect((tab.line, tab.character, tab.reveal), (40, 3, 1));
    expect(rpc.called('doc.close'), isEmpty);
  });

  for (final reopenedPath in [path, '/alias/link.rs']) {
    test('canceling close merges the tab opened at $reopenedPath', () async {
      final rpc = FakeEditorRpc()..canonicalPath = path;
      final tabs = EditorTabs(registry: DocRegistry(rpc: rpc));
      addTearDown(tabs.dispose);
      await tabs.open('space', const FileTab(path), line: 10, character: 2);
      final original = tabs.activeTab('space')!;
      final doc = original.doc!;
      doc.controller.replaceSelection('local');
      final confirming = Completer<void>();
      final choice = Completer<EditorCloseChoice>();
      tabs.confirmClose = (_) {
        confirming.complete();
        return choice.future;
      };
      final closing = tabs.close('space', original.id);
      await confirming.future;

      await tabs.open('space', FileTab(reopenedPath), line: 40, character: 3);
      expect(tabs.activeOf('space'), 'editor-2');
      choice.complete(EditorCloseChoice.cancel);

      expect(await closing, isFalse);
      expect(tabs.tabsOf('space'), [original]);
      expect(tabs.activeTab('space'), same(original));
      expect((original.line, original.character, original.reveal), (40, 3, 2));
      expect(original.doc, same(doc));
      expect(doc.controller.text, 'localabc');
      expect(rpc.called('doc.close'), isEmpty);
      tabs.confirmClose = (_) async => EditorCloseChoice.discard;
      expect(await tabs.close('space', original.id), isTrue);
      expect(rpc.called('doc.close').single['path'], path);
    });
  }

  test('reopening a failed path retries in the same tab', () async {
    final rpc = FakeEditorRpc()..openError = const RpcFailure(-1, 'not_found');
    final tabs = EditorTabs(registry: DocRegistry(rpc: rpc));
    addTearDown(tabs.dispose);
    await tabs.open('space', const FileTab(path));
    final tab = tabs.activeTab('space')!;
    expect(tab.doc!.failure, OpenFailure.notFound);

    rpc.openError = null;
    await Future.wait([
      tabs.open('space', const FileTab(path)),
      tabs.open('space', const FileTab(path), line: 40, character: 3),
    ]);

    expect(rpc.called('doc.open').map((args) => args['path']), [path, path]);
    expect(tabs.tabsOf('space'), [tab]);
    expect(tabs.activeTab('space'), same(tab));
    expect(tab.doc!.failure, isNull);
    expect(tab.doc!.controller.text, 'abc');
    expect((tab.line, tab.character, tab.reveal), (40, 3, 1));
    expect(rpc.called('doc.close'), isEmpty);
    expect(await tabs.close('space', tab.id), isTrue);
    expect(rpc.called('doc.close').single['path'], path);
  });

  test('a failed tab cannot shadow a successful alias open', () async {
    final rpc = FakeEditorRpc()..openError = const RpcFailure(-1, 'not_found');
    final tabs = EditorTabs(registry: DocRegistry(rpc: rpc));
    addTearDown(tabs.dispose);
    await tabs.open('space', const FileTab(path));

    rpc
      ..openError = null
      ..canonicalPath = path;
    await tabs.open('space', const FileTab('/alias/link.rs'));
    final ready = tabs.activeTab('space')!;
    expect(ready.doc!.failure, isNull);
    await tabs.open('space', const FileTab(path));
    expect(tabs.activeTab('space'), same(ready));

    ready.doc!.controller.replaceSelection('local');
    tabs.confirmClose = (_) async => EditorCloseChoice.cancel;
    expect(await tabs.close('space', ready.id), isFalse);
  });

  test('close_dirty_asks_and_cancel_keeps_tab', () async {
    final rpc = FakeEditorRpc();
    final tabs = EditorTabs(registry: DocRegistry(rpc: rpc));
    await tabs.open('space', const FileTab(path));
    final tab = tabs.activeTab('space')!;
    tab.doc!.controller.replaceSelection('x');
    var asked = 0;
    tabs.confirmClose = (tab) async {
      asked++;
      return EditorCloseChoice.cancel;
    };
    expect(await tabs.close('space', tab.id), isFalse);
    expect(asked, 1);
    expect(tabs.activeTab('space'), tab);
    tabs.dispose();
  });

  test('closing_file_view_preserves_shared_diff_document', () async {
    final rpc = FakeEditorRpc();
    final tabs = EditorTabs(registry: DocRegistry(rpc: rpc));
    addTearDown(tabs.dispose);
    await tabs.open('file', const FileTab(path));
    await tabs.open('diff', const DiffTab(path));
    final file = tabs.activeTab('file')!;
    final diff = tabs.activeTab('diff')!;
    expect(file.doc, same(diff.doc));
    file.doc!.controller.replaceSelection('local');
    var confirmations = 0;
    tabs.confirmClose = (_) async {
      confirmations++;
      return EditorCloseChoice.cancel;
    };
    expect(await tabs.close('file', file.id), isTrue);
    expect(confirmations, 0);
    expect(diff.doc!.controller.text, 'localabc');
    expect(rpc.called('doc.revert'), isEmpty);
    expect(await tabs.close('diff', diff.id), isFalse);
    expect(confirmations, 1);
  });

  test('simultaneous_closes_only_confirm_the_last_shared_view', () async {
    final rpc = FakeEditorRpc();
    final tabs = EditorTabs(registry: DocRegistry(rpc: rpc));
    addTearDown(tabs.dispose);
    await tabs.open('space', const FileTab(path));
    await tabs.open('space', const DiffTab(path));
    final [file, diff] = tabs.tabsOf('space');
    file.doc!.controller.replaceSelection('local');
    var confirmations = 0;
    tabs.confirmClose = (_) async {
      confirmations++;
      return EditorCloseChoice.cancel;
    };
    expect(
      await Future.wait([
        tabs.close('space', file.id),
        tabs.close('space', diff.id),
      ]),
      [true, false],
    );
    expect(confirmations, 1);
  });

  test('dirty_document_with_remote_lease_closes_without_prompt', () async {
    final rpc = FakeEditorRpc()
      ..lease = other
      ..dirty = true;
    final tabs = EditorTabs(registry: DocRegistry(rpc: rpc));
    addTearDown(tabs.dispose);
    await tabs.open('space', const FileTab(path));
    final tab = tabs.activeTab('space')!;
    expect(tabs.dirtyTabs, isEmpty);
    expect(await tabs.close('space', tab.id), isTrue);
    expect(rpc.called('doc.revert'), isEmpty);
  });
}
