import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/model/protocol.dart';

import 'document_test.dart' show FakeEditorRpc, path;

class SaveRpc extends FakeEditorRpc {
  String hash = 'disk2';

  @override
  Future<JsonObject> call(String method, JsonObject params) async {
    if (method == 'doc.save') {
      calls.add((method, params));
      if (params['base_hash'] != hash) {
        throw const RpcFailure(-1, 'fs_conflict');
      }
      return {'hash': 'saved'};
    }
    if (method == 'fs.read') return {'hash': hash, 'text': 'disk'};
    return super.call(method, params);
  }
}

class _HashlessRpc extends SaveRpc {
  @override
  Future<JsonObject> call(String method, JsonObject params) async =>
      method == 'fs.read' ? {'text': 'disk'} : super.call(method, params);
}

void main() {
  test('disk_change_when_dirty_shows_banner_keeps_text', () async {
    final rpc = SaveRpc();
    final doc = EditorDocument(path: path, rpc: rpc);
    await doc.open();
    doc.controller.replaceSelection('local ');
    doc.applyEvent(
      const DocEvent(
        path: path,
        kind: DocEventKind.disk,
        version: 1,
        diskHash: 'disk2',
      ),
    );
    expect(doc.controller.text, 'local abc');
    expect(doc.diskState, DiskState.changedOnDisk);
    final result = await doc.save();
    expect(result, isA<SaveConflict>());
    expect(rpc.called('doc.save'), hasLength(1));
    expect(rpc.called('fs.write'), isEmpty);
    await doc.close();
    doc.dispose();
  });

  test(
    'conflict_read_without_hash_fails_instead_of_offering_overwrite',
    () async {
      final rpc = _HashlessRpc();
      final doc = EditorDocument(path: path, rpc: rpc);
      await doc.open();
      expect(await doc.readConflict(), isA<SaveFailed>());
      await doc.close();
      doc.dispose();
    },
  );

  test('save_overwrite_with_edited_text_sends_one_change_then_save', () async {
    final rpc = SaveRpc();
    final doc = EditorDocument(path: path, rpc: rpc);
    await doc.open();
    final result = await doc.saveOverwrite(
      const SaveConflict('disk', 'disk2'),
      text: 'fixed',
    );
    expect(result, isA<Saved>());
    expect(rpc.calls.map((call) => call.$1), [
      'doc.open',
      'doc.lease',
      'doc.change',
      'doc.save',
    ]);
    expect(rpc.called('doc.save').single['base_hash'], 'disk2');
    expect(doc.dirty, isFalse);
    await doc.close();
    doc.dispose();
  });
}
