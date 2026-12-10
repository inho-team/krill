import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/editor_tabs.dart';
import 'package:krill_app/editor/registry.dart';
import 'package:krill_app/model/protocol.dart';

import 'document_test.dart' show FakeEditorRpc, path;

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
}
