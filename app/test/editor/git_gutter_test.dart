import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/gutter.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/git_gutter.dart';
import 'package:krill_app/model/protocol.dart';

import 'document_test.dart' show FakeEditorRpc, path;

class _GitRpc extends FakeEditorRpc {
  @override
  Future<JsonObject> call(String method, JsonObject params) async {
    switch (method) {
      case 'git.show':
        return {'text': 'zero\nold one\nsame\nold two'};
      case 'git.diff':
        return {
          'text':
              'diff --git a/file.rs b/file.rs\n--- a/file.rs\n+++ b/file.rs\n'
              '@@ -2 +2 @@\n-old one\n+new one\n'
              '@@ -4 +4 @@\n-old two\n+new two\n',
        };
      case 'git.stage_hunk':
        calls.add((method, params));
        return {};
      default:
        return super.call(method, params);
    }
  }
}

void main() {
  test('revert_rejects_hunk_from_before_latest_edit', () async {
    final rpc = _GitRpc()..text = 'zero\nnew one\nsame\nnew two';
    final doc = EditorDocument(path: path, rpc: rpc);
    await doc.open();
    final model = GutterModel();
    final gutter = GitGutter(doc, model);
    addTearDown(() async {
      gutter.dispose();
      model.dispose();
      await doc.close();
      doc.dispose();
    });
    await gutter.start();
    final oldHunk = gutter.hunkAt(1)!;
    doc.controller.replaceSelection('inserted\n');
    expect(gutter.revert(oldHunk), isFalse);
    expect(doc.controller.text, 'inserted\nzero\nnew one\nsame\nnew two');
  });

  test('revert_is_undoable_editor_edit', () async {
    final rpc = _GitRpc()..text = 'zero\nnew one\nsame\nnew two';
    final doc = EditorDocument(path: path, rpc: rpc);
    await doc.open();
    final gutter = GitGutter(doc, GutterModel());
    await gutter.start();
    expect(gutter.revert(gutter.hunkAt(1)!), isTrue);
    await Future<void>.delayed(Duration.zero);
    expect(doc.controller.text, 'zero\nold one\nsame\nnew two');
    expect(rpc.called('git.revert_hunk'), isEmpty);
    expect(rpc.called('doc.change'), hasLength(1));
    doc.controller.undo();
    expect(doc.controller.text, 'zero\nnew one\nsame\nnew two');
    gutter.dispose();
    gutter.model.dispose();
    await doc.close();
    doc.dispose();
  });

  test('stage_sends_overlapping_hunk_only', () async {
    final rpc = _GitRpc();
    final doc = EditorDocument(path: path, rpc: rpc);
    await doc.open();
    final gutter = GitGutter(doc, GutterModel());
    final patch = await gutter.patchAt('/project', 3);
    expect(patch, contains('-old two\n+new two'));
    expect(patch, isNot(contains('new one')));
    await gutter.stage(patch!);
    expect(rpc.called('git.stage_hunk').single['patch'], patch);
    doc.controller.replaceSelection('x');
    await expectLater(gutter.stage(patch), throwsStateError);
    expect(rpc.called('git.stage_hunk'), hasLength(1));
    gutter.dispose();
    gutter.model.dispose();
    await doc.close();
    doc.dispose();
  });
}
