import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/intel_document.dart';
import 'package:krill_app/editor/protocol.dart';

import '../document_test.dart' show FakeEditorRpc, flush, path;
import '../fakes.dart';

void main() {
  late FakeEditorRpc rpc;
  late EditorDocument doc;

  setUp(() async {
    rpc = FakeEditorRpc()..text = 'abc def';
    doc = EditorDocument(path: path, rpc: rpc);
    await doc.open();
  });

  tearDown(() async {
    await doc.close();
    doc.dispose();
  });

  test('apply_local_edits_is_one_undo_and_sequential_doc_change', () async {
    final intel = EditorDocumentIntel(doc, FakeIntelBridge());
    const changes = [
      Change(range: DocRange(Pos(0, 4), Pos(0, 7)), text: 'y'),
      Change(range: DocRange(Pos(0, 0), Pos(0, 3)), text: 'x'),
    ];
    await intel.applyLocalEdits(changes);
    await flush();
    expect(intel.text, 'x y');
    final sent = rpc.called('doc.change').single['changes'] as List;
    var result = 'abc def';
    for (final json in sent) {
      final edit = Change.fromJson(json as Map<String, dynamic>);
      result = result.replaceRange(
        edit.range!.start.character,
        edit.range!.end.character,
        edit.text,
      );
    }
    expect(result, 'x y');
    doc.controller.undo();
    expect(intel.text, 'abc def');
  });

  test('change_batches_emitted_for_local_and_remote', () async {
    final received = <DocChangeBatch>[];
    final sub = doc.changeBatches.listen(received.add);
    addTearDown(sub.cancel);
    doc.controller.replaceSelection('x');
    await flush();
    doc.applyEvent(
      DocEvent(
        path: path,
        kind: DocEventKind.changed,
        version: doc.version + 1,
        changes: const [Change(text: 'remote')],
        dirty: true,
      ),
    );
    await flush();
    expect(received.map((batch) => batch.local), [true, false]);
    expect(received.map((batch) => batch.changes.single.text), ['x', 'remote']);
  });

  test('next_edit_key_and_request_key_share_counter', () {
    expect({
      for (var i = 0; i < 1000; i++)
        (i.isEven ? nextEditKey() : doc.requestKey()).requestId,
    }, hasLength(1000));
  });

  test('intel_document_targets_daemon_canonical_path', () async {
    rpc.canonicalPath = '/canonical/a.rs';
    final alias = EditorDocument(path: '/alias/a.rs', rpc: rpc);
    try {
      await alias.open();
      final intel = EditorDocumentIntel(alias, FakeIntelBridge());
      expect(intel.target.toJson(), {'path': '/canonical/a.rs'});
    } finally {
      await alias.close();
      alias.dispose();
    }
  });
}
