import 'dart:async';

import 'package:flutter/services.dart' show TextRange;
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/editor/registry.dart';
import 'package:krill_app/editor/rpc.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/doc.dart' show HolderView;
import 'package:krill_app/src/rust/api/session.dart' show Session;
import 'package:krill_app/src/rust/api/watch/event.dart';
import 'package:re_editor/re_editor.dart';

import '../support/doc_session.dart';
import '../support/watch_events.dart';

const owner = HolderView(conn: '7', device: 'local');
const other = HolderView(conn: '8', device: 'local');
const path = '/project/file.rs';

JsonObject _json(HolderView holder) => {
  'conn': holder.conn,
  'device': holder.device,
};

class FakeEditorRpc implements EditorRpc {
  final events = StreamController<DocEvent>.broadcast();
  final reconnects = StreamController<void>.broadcast();
  final calls = <(String, JsonObject)>[];
  HolderView you = owner;
  HolderView? lease;
  String text = 'abc';
  String? canonicalPath;
  int version = 1;
  bool disconnectEdits = false;
  bool binary = false;
  bool dirty = false;
  String? diskHash = 'old';
  bool? diskChanged;
  Object? changeError;
  RpcFailure? openError, closeError;
  Completer<void>? openGate;

  late final _typed = docSession(call);

  @override
  Future<T> rpc<T>(Future<T> Function(Session session) body) => body(_typed);

  @override
  Stream<DocEvent> get docEvents => events.stream;

  @override
  Stream<void> get reconnected => reconnects.stream;

  @override
  Future<JsonObject> call(String method, JsonObject params) async {
    calls.add((method, params));
    if (method == 'doc.open' && openGate != null) {
      final gate = openGate!;
      openGate = null;
      await gate.future;
    }
    return switch (method) {
      'doc.open' when openError != null => throw openError!,
      'doc.open' when binary => throw const RpcFailure(-1, 'fs_binary'),
      'doc.open' => {
        'path': canonicalPath,
        'version': version,
        'text': text,
        'disk_hash': diskHash,
        'disk_changed': diskChanged,
        'dirty': dirty,
        'lease': lease == null ? null : _json(lease!),
        'you': _json(you),
        'read_only': false,
      },
      'doc.lease' => {
        'version': version,
        'text': text,
        'you': _json(lease = you),
      },
      'doc.change' when disconnectEdits => throw const RpcFailure(
        -1,
        'unavailable',
      ),
      'doc.change' when changeError != null => throw changeError!,
      'doc.change' => {'version': ++version},
      'doc.revert' => {'version': ++version, 'text': text},
      'doc.close' when closeError != null => throw closeError!,
      'doc.close' => {},
      _ => throw StateError(method),
    };
  }

  List<JsonObject> called(String method) => [
    for (final (name, args) in calls)
      if (name == method) args,
  ];

  void reconnect({required String recoveredText, int recoveredVersion = 1}) {
    version = recoveredVersion;
    lease = null;
    you = other;
    text = recoveredText;
    disconnectEdits = false;
    reconnects.add(null);
  }
}

Future<void> flush() => Future<void>.delayed(Duration.zero);

void main() {
  late FakeEditorRpc rpc;
  late EditorDocument doc;

  setUp(() {
    rpc = FakeEditorRpc();
    doc = EditorDocument(path: path, rpc: rpc);
  });
  tearDown(() async {
    await doc.close();
    doc.dispose();
  });

  test('open_free_doc_takes_lease', () async {
    await doc.open();
    expect(doc.leasedByMe, isTrue);
    expect(rpc.called('doc.lease'), hasLength(1));
  });

  test('same_device_other_conn_is_not_mine', () async {
    rpc.lease = other;
    await doc.open();
    expect(doc.leasedByMe, isFalse);
    expect(doc.readOnlyReason, ReadOnlyReason.leasedElsewhere);
  });

  test('released_remote_lease_keeps_take_lease_available', () async {
    rpc.lease = other;
    await doc.open();
    doc.applyEvent(
      const DocEvent(path: path, kind: DocEventKind.lease, version: 1),
    );
    expect(doc.leaseHolder, isNull);
    expect(doc.readOnlyReason?.name, 'noLease');
  });

  test('binary_open_sets_failure', () async {
    rpc.binary = true;
    await doc.open();
    expect(doc.failure, OpenFailure.binary);
  });

  test('one_edit_one_doc_change_from_batch', () async {
    await doc.open();
    doc.controller.replaceSelection('한');
    await flush();
    final call = rpc.called('doc.change').single;
    expect(call['changes'], [
      {
        'range': {
          'start': {'line': 0, 'character': 0},
          'end': {'line': 0, 'character': 0},
        },
        'text': '한',
      },
    ]);
    expect((call['key'] as JsonObject)['request_id'], isA<String>());
  });

  test('lease_lost_while_composing_drops_marked_text', () async {
    await doc.open();
    final controller = doc.controller;
    controller.value = CodeLineEditingValue(
      codeLines: CodeLines.fromText('ㅎabc'),
      selection: const CodeLineSelection.collapsed(index: 0, offset: 1),
      composing: const TextRange(start: 0, end: 1),
    );
    doc.applyEvent(
      const DocEvent(
        path: path,
        kind: DocEventKind.lease,
        version: 1,
        holder: other,
      ),
    );
    expect(doc.controller.text, 'abc');
    expect(doc.readOnly, isTrue);
    expect(rpc.called('doc.change'), isEmpty);
  });

  test('reconnect_replays_on_matching_text_after_version_reset', () async {
    await doc.open();
    doc.controller.replaceSelection('x');
    await flush();
    expect(doc.version, 2);
    rpc.disconnectEdits = true;
    doc.controller.replaceSelection('한');
    await flush();

    rpc.reconnect(recoveredText: 'xabc');
    await flush();

    expect(rpc.called('doc.change').map((call) => call['version']), [1, 2, 1]);
    expect(doc.controller.text, 'x한abc');
    expect(doc.leasedByMe, isTrue);
    expect(doc.you, other);
  });

  test('reconnect_preserves_local_text_when_remote_text_differs', () async {
    await doc.open();
    rpc.disconnectEdits = true;
    doc.controller.replaceSelection('한');
    await flush();

    rpc.reconnect(recoveredText: 'remote');
    await flush();

    expect(rpc.called('doc.change'), hasLength(1));
    expect(doc.controller.text, '한abc');
    expect(doc.dirty, isTrue);
    expect(doc.leasedByMe, isTrue);
    expect(doc.readOnly, isTrue);
  });

  test('reconnect_skips_edit_already_present_on_daemon', () async {
    await doc.open();
    rpc.disconnectEdits = true;
    doc.controller.replaceSelection('한');
    await flush();

    rpc.reconnect(recoveredText: '한abc');
    await flush();

    expect(rpc.called('doc.change'), hasLength(1));
    expect(doc.controller.text, '한abc');
    expect(doc.leasedByMe, isTrue);
  });

  test('reconnect_auto_leases_free_document_after_remote_update', () async {
    await doc.open();
    doc.controller.replaceSelection('x');
    await flush();

    rpc.reconnect(recoveredText: 'remote');
    await flush();

    expect(doc.leasedByMe, isTrue);
    expect(doc.controller.text, 'remote');
  });

  test('too_large_edit_resyncs_and_marks_document_read_only', () async {
    await doc.open();
    rpc.changeError = const RpcFailure(-1, 'fs_too_large');
    doc.controller.replaceSelection('x');
    await flush();
    expect(rpc.called('doc.open'), hasLength(2));
    expect(doc.readOnlyReason, ReadOnlyReason.tooLarge);
    expect(doc.controller.text, 'abc');
  });

  test('non_transport_edit_rejections_resync_and_notify', () async {
    final notices = <EditorNotice>[];
    final sub = doc.notices.listen(notices.add);
    addTearDown(sub.cancel);
    await doc.open();
    for (final error in [
      const RpcFailure(-1, 'invalid_range'),
      ArgumentError(),
    ]) {
      rpc.changeError = error;
      doc.controller.replaceSelection('x');
      await flush();
      expect(doc.controller.text, 'abc');
    }
    expect(rpc.called('doc.open'), hasLength(3));
    expect(notices.map((notice) => notice.name), [
      'editRejected',
      'editRejected',
    ]);
  });

  test('close_attempts_rpc_while_offline', () async {
    await doc.open();
    rpc.disconnectEdits = true;
    doc.controller.replaceSelection('x');
    await flush();
    expect(rpc.called('doc.open'), hasLength(1));
    await doc.close();
    expect(rpc.called('doc.close'), hasLength(1));
  });

  test('closing_after_daemon_forgot_document_succeeds', () async {
    await doc.open();
    rpc.closeError = const RpcFailure(-1, 'doc_not_open');
    await doc.close();
    expect(rpc.called('doc.close'), hasLength(1));
  });

  test('reconnect_arriving_during_resync_reacquires_lease', () async {
    await doc.open();
    final gate = rpc.openGate = Completer<void>();
    rpc.changeError = const RpcFailure(-1, 'invalid_range');
    doc.controller.replaceSelection('x');
    await flush();
    expect(rpc.called('doc.open'), hasLength(2));
    rpc.reconnect(recoveredText: 'abc');
    await flush();
    gate.complete();
    await flush();
    expect(doc.leasedByMe, isTrue);
  });

  test('failed_resync_blocks_edits_until_snapshot_recovers', () async {
    await doc.open();
    rpc.changeError = const RpcFailure(-1, 'invalid_range');
    rpc.openError = const RpcFailure(-1, 'fs_forbidden');
    doc.controller.replaceSelection('x');
    await flush();
    expect(doc.readOnly, isTrue);
    rpc.openError = null;
    rpc.reconnect(recoveredText: 'abc');
    await flush();
    expect(doc.readOnly, isFalse);
    expect(doc.controller.text, 'abc');
  });

  test('changed_event_uses_explicit_clean_state', () async {
    rpc.lease = other;
    rpc.dirty = true;
    await doc.open();
    doc.applyEvent(
      DocEvent.fromView(
        docEvent({
          'path': path,
          'kind': 'changed',
          'version': 2,
          'dirty': false,
          'changes': [const Change(text: 'clean').toJson()],
        }) as WatchEvent_Doc,
      ),
    );
    expect(doc.controller.text, 'clean');
    expect(doc.dirty, isFalse);
  });

  test('legacy_changed_event_uses_snapshot_dirty_state', () async {
    rpc.lease = other;
    rpc.dirty = true;
    await doc.open();
    rpc.version = 2;
    rpc.text = 'clean';
    rpc.dirty = false;
    doc.applyEvent(
      const DocEvent(
        path: path,
        kind: DocEventKind.changed,
        version: 2,
        changes: [Change(text: 'clean')],
      ),
    );
    await flush();
    expect(rpc.called('doc.open'), hasLength(2));
    expect(doc.controller.text, 'clean');
    expect(doc.dirty, isFalse);
  });

  test('version_mismatch_reports_discarded_local_edit', () async {
    final notices = <EditorNotice>[];
    final sub = doc.notices.listen(notices.add);
    addTearDown(sub.cancel);
    await doc.open();
    rpc.changeError = const RpcFailure(-1, 'doc_version_mismatch');
    rpc.version = 5;
    rpc.text = 'remote';
    doc.controller.replaceSelection('local');
    await flush();
    expect(doc.controller.text, 'remote');
    expect(doc.version, 5);
    expect(notices.map((notice) => notice.name), contains('editRejected'));
  });

  test('resync_recalculates_deleted_changed_and_clean_disk_state', () async {
    rpc.dirty = true;
    rpc.diskChanged = true;
    await doc.open();
    expect(doc.diskState, DiskState.changedOnDisk);
    rpc.diskHash = null;
    rpc.reconnect(recoveredText: 'abc');
    await flush();
    expect(doc.diskState, DiskState.deletedOnDisk);
    rpc.diskHash = 'new';
    rpc.diskChanged = false;
    rpc.dirty = false;
    rpc.reconnect(recoveredText: 'fresh');
    await flush();
    expect(doc.diskState, DiskState.inSync);
  });

  test('legacy_open_without_disk_changed_infers_it_like_before', () async {
    // A daemon that predates `disk_changed` omits it (fake leaves it null).
    rpc.dirty = true;
    rpc.diskHash = 'a';
    await doc.open();
    expect(doc.diskState, DiskState.inSync);
    rpc.diskHash = 'b';
    rpc.reconnect(recoveredText: 'abc');
    await flush();
    expect(doc.diskState, DiskState.changedOnDisk);
    rpc.reconnect(recoveredText: 'abc');
    await flush();
    expect(doc.diskState, DiskState.changedOnDisk);
    rpc.dirty = false;
    rpc.reconnect(recoveredText: 'abc');
    await flush();
    expect(doc.diskState, DiskState.inSync);
  });

  test('registry_opens_once_per_path', () async {
    final registry = DocRegistry(rpc: rpc);
    final docs = await Future.wait([
      registry.acquire(path),
      registry.acquire(path),
    ]);
    expect(identical(docs.first, docs.last), isTrue);
    expect(rpc.called('doc.open'), hasLength(1));
    await registry.release(docs.first);
    expect(rpc.called('doc.close'), isEmpty);
    await registry.release(docs.last);
    expect(rpc.called('doc.close'), hasLength(1));
  });

  test('registry_shares_canonical_document_for_concurrent_aliases', () async {
    rpc.canonicalPath = path;
    final registry = DocRegistry(rpc: rpc);
    final [first, second] = await Future.wait([
      registry.acquire('/alias/FILE.rs'),
      registry.acquire('/another/file.rs'),
    ]);
    expect(first, same(second));
    expect(first.path, path);
    expect(rpc.called('doc.lease').single['path'], path);
    final canonical = await registry.acquire(path);
    expect(canonical, same(first));
    expect(rpc.called('doc.open'), hasLength(2));
    first.applyEvent(
      const DocEvent(
        path: path,
        kind: DocEventKind.changed,
        version: 2,
        dirty: false,
        changes: [Change(text: 'canonical event')],
      ),
    );
    expect(second.controller.text, 'canonical event');
    await registry.release(first);
    await registry.release(second);
    expect(rpc.called('doc.close'), isEmpty);
    await registry.release(canonical);
    expect(rpc.called('doc.close').single['path'], path);
  });

  test('registry_alias_can_open_after_the_canonical_open_fails', () async {
    final registry = DocRegistry(rpc: rpc);
    rpc.openError = const RpcFailure(-1, 'not_found');
    final failed = await registry.acquire(path);
    expect(failed.failure, OpenFailure.notFound);

    rpc.openError = null;
    rpc.canonicalPath = path;
    final opened = await registry.acquire('/alias/file.rs');
    expect(opened, isNot(same(failed)));
    expect(opened.failure, isNull);
    expect(opened.controller.text, 'abc');
    expect(await registry.acquire(path), same(opened));
    expect(rpc.called('doc.open'), hasLength(2));

    await registry.release(failed);
    await registry.release(opened);
    expect(rpc.called('doc.close'), isEmpty);
    await registry.release(opened);
    expect(rpc.called('doc.close').single['path'], path);
  });

  for (final releaseFirst in [false, true]) {
    test(
      'registry serializes alias open and release (release first: $releaseFirst)',
      () async {
        rpc.canonicalPath = path;
        final registry = DocRegistry(rpc: rpc);
        final original = await registry.acquire(path);
        final gate = rpc.openGate = Completer<void>();
        const alias = '/alias/file.rs';
        Future<void>? releasing;
        if (releaseFirst) releasing = registry.release(original);
        final opening = registry.acquire(alias);
        try {
          await flush();
          expect(rpc.called('doc.open').last['path'], alias);
          if (!releaseFirst) {
            releasing = registry.release(original);
            await flush();
          }
          expect(rpc.called('doc.close'), hasLength(releaseFirst ? 1 : 0));
          expect(
            rpc.calls
                .where((call) => call.$1 != 'doc.lease')
                .map((call) => (call.$1, call.$2['path'])),
            [
              ('doc.open', path),
              if (releaseFirst) ('doc.close', path),
              ('doc.open', alias),
            ],
          );
        } finally {
          gate.complete();
        }

        final reopened = await opening;
        await releasing;
        expect(reopened, releaseFirst ? isNot(same(original)) : same(original));
        expect(rpc.called('doc.close'), hasLength(releaseFirst ? 1 : 0));
        await registry.release(reopened);
        expect(rpc.called('doc.close').map((args) => args['path']), [
          if (releaseFirst) path,
          path,
        ]);
      },
    );
  }

  test('registry_config_and_syntax_do_not_block_other_documents', () async {
    final config = Completer<String?>();
    final syntax = Completer<void>();
    final syntaxStarted = Completer<void>();
    final registry = DocRegistry(
      rpc: rpc,
      readConfig: (name) async =>
          name == '/slow/.editorconfig' ? config.future : null,
      syntax: (name, _) async {
        if (name == '/slow/file.rs') {
          syntaxStarted.complete();
          await syntax.future;
        }
        return null;
      },
    );
    final existing = await registry.acquire(path);
    final slow = registry.acquire('/slow/file.rs');
    final other = registry.acquire('/other/file.rs');
    try {
      await flush();
      expect(rpc.called('doc.open').map((args) => args['path']), [
        path,
        '/other/file.rs',
      ]);
      config.complete(null);
      await syntaxStarted.future;

      final released = registry.release(existing);
      final next = registry.acquire('/next/file.rs');
      await flush();
      expect(rpc.called('doc.close').single['path'], path);
      expect(rpc.called('doc.open').last['path'], '/next/file.rs');
      await released;
      await registry.release(await next);
    } finally {
      if (!config.isCompleted) config.complete(null);
      syntax.complete();
      await registry.release(await slow);
      await registry.release(await other);
    }
  });
}
