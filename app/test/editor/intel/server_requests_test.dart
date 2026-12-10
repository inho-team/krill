import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/server_requests.dart';
import 'package:krill_app/editor/diagnostics.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/edit_applier.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_events.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';
import 'package:krill_app/model/protocol.dart';

import '../fakes.dart';

class _Bridge extends FakeIntelBridge {
  String? params;
  List<fx.EditStep> steps = [];
  @override
  Future<fx.ApplyEditRequest> parseApplyEditRequest({
    required String paramsJson,
  }) async {
    params = paramsJson;
    return const fx.ApplyEditRequest(editJson: '{}', label: 'Refactor');
  }

  @override
  Future<List<String>> workspaceEditNeedsBase({
    required String editJson,
  }) async => [];
  @override
  Future<List<fx.EditStep>> workspaceEditToSteps({
    required String editJson,
    required List<fx.PathBase> bases,
  }) async => steps;
}

void main() {
  testWidgets('accepted_server_edit_does_not_expire_during_apply', (
    tester,
  ) async {
    final bridge = _Bridge()
      ..steps = [
        const fx.EditStep.create(
          path: '/p/new.rs',
          overwrite: false,
          ignoreIfExists: false,
        ),
      ];
    final preview = Completer<Set<int>?>();
    final applying = Completer<JsonObject>();
    var attempts = 0;
    var notices = 0;
    final applier = EditApplier(
      bridge: bridge,
      call: (method, _) async {
        if (method == 'edit.apply') {
          attempts++;
          return applying.future;
        }
        return {'dir': '/p'};
      },
      newKey: nextEditKey,
      openDoc: (_) => null,
      preview: (_) => preview.future,
    );
    final requests = DesktopServerRequests(
      bridge: bridge,
      applier: () => applier,
      onExpired: () => notices++,
    );
    final reply = requests.handle('workspace/applyEdit', {});
    await tester.pump();
    await tester.pump(const Duration(seconds: 54));
    preview.complete({0});
    await tester.pump();
    expect(attempts, 1);
    await tester.pump(const Duration(seconds: 2));
    applying.complete({'applied': true});
    expect(await reply, {'applied': true});
    expect(notices, 0);
  });

  testWidgets('server_edit_expiry_closes_preview_and_prevents_late_apply', (
    tester,
  ) async {
    final bridge = _Bridge()
      ..steps = [
        const fx.EditStep.create(
          path: '/p/new.rs',
          overwrite: false,
          ignoreIfExists: false,
        ),
      ];
    final preview = Completer<Set<int>?>();
    var applied = false;
    var notices = 0;
    final applier = EditApplier(
      bridge: bridge,
      call: (method, _) async {
        if (method == 'edit.apply') applied = true;
        return {'dir': '/p'};
      },
      newKey: nextEditKey,
      openDoc: (_) => null,
      preview: (request) {
        request.cancellation!.addListener(() => preview.complete(null));
        return preview.future;
      },
    );
    final requests = DesktopServerRequests(
      bridge: bridge,
      applier: () => applier,
      onExpired: () => notices++,
    );
    addTearDown(requests.cancelPending);
    Object? reply;
    final handled = requests
        .handle('workspace/applyEdit', {})
        .then((value) => reply = value);
    await tester.pump();
    await tester.pump(const Duration(seconds: 54));
    expect(preview.isCompleted, isFalse);
    await tester.pump(const Duration(seconds: 1));
    expect(preview.isCompleted, isTrue);
    expect(reply, {'applied': false, 'failureReason': 'expired'});
    expect(applied, isFalse);
    expect(notices, 1);
    await handled;
  });

  test('apply_edit_preview_closed_replies_not_applied', () async {
    final bridge = _Bridge()
      ..steps = [
        const fx.EditStep.create(
          path: '/p/new.rs',
          overwrite: false,
          ignoreIfExists: false,
        ),
      ];
    final previewVisible = Completer<void>();
    final replies = <JsonObject>[];
    final answered = Completer<void>();
    Future<JsonObject> call(String method, JsonObject args) async {
      if (method == 'lsp.reply') {
        replies.add(args);
        answered.complete();
      } else if (method == 'edit.apply') {
        fail('A cancelled server preview must not apply');
      }
      return {'dir': '/p'};
    }

    final applier = EditApplier(
      bridge: bridge,
      call: call,
      newKey: nextEditKey,
      openDoc: (_) => null,
      preview: (request) {
        final wait = Completer<Set<int>?>();
        request.cancellation!.addListener(() => wait.complete(null));
        previewVisible.complete();
        return wait.future;
      },
    );
    final requests = DesktopServerRequests(
      bridge: bridge,
      applier: () => applier,
    );
    final events = StreamController<JsonObject>();
    final client = LspClient(call: call, newKey: nextEditKey);
    final caps = CapabilityRegistry();
    final diagnostics = EditorDiagnostics(FakeDiagnosticsBackend());
    final status = LspStatusModel(client: client, caps: caps, bridge: bridge);
    final router = LspEventRouter(
      events: events.stream,
      client: client,
      status: status,
      diagnostics: diagnostics,
      requests: requests,
    );
    events.add({
      'type': 'lsp',
      'method': 'workspace/applyEdit',
      'params': {'edit': {}},
      'token': 't1',
    });
    await previewVisible.future;
    requests.cancelPending();
    await answered.future;
    expect(replies, [
      {
        'token': 't1',
        'result': {'applied': false, 'failureReason': 'cancelled'},
      },
    ]);
    expect(bridge.params, '{"edit":{}}');
    await router.close();
    await events.close();
    status.dispose();
    caps.dispose();
    diagnostics.dispose();
  });

  test('closing_a_pane_cancels_only_its_server_edit', () async {
    final bridge = _Bridge()
      ..steps = [
        const fx.EditStep.create(
          path: '/p/new.rs',
          overwrite: false,
          ignoreIfExists: false,
        ),
      ];
    final firstShown = Completer<void>();
    final secondShown = Completer<void>();
    EditApplier pane(Completer<void> shown) => EditApplier(
      bridge: bridge,
      call: (_, _) async => const {},
      newKey: nextEditKey,
      openDoc: (_) => null,
      preview: (request) {
        final wait = Completer<Set<int>?>();
        request.cancellation!.addListener(() => wait.complete(null));
        shown.complete();
        return wait.future;
      },
    );
    final first = pane(firstShown);
    final second = pane(secondShown);
    var active = first;
    final requests = DesktopServerRequests(
      bridge: bridge,
      applier: () => active,
    );
    final firstReply = requests.handle('workspace/applyEdit', {});
    await firstShown.future;
    active = second;
    var secondReplied = false;
    final secondReply = requests.handle('workspace/applyEdit', {}).then((
      reply,
    ) {
      secondReplied = true;
      return reply;
    });
    await secondShown.future;
    requests.cancelPending(owner: first);
    expect(await firstReply, {'applied': false, 'failureReason': 'cancelled'});
    expect(secondReplied, isFalse);
    requests.cancelPending();
    expect(await secondReply, {'applied': false, 'failureReason': 'cancelled'});
  });

  test(
    'server_apply_edit_single_current_file_applies_and_replies_true',
    () async {
      final doc = FakeIntelDocument();
      final bridge = _Bridge()
        ..steps = [
          const fx.EditStep.text(
            path: '/p/a.rs',
            base: fx.Base.version(1),
            changes: [fx.Change(text: 'new')],
          ),
        ];
      final applier = EditApplier(
        bridge: bridge,
        call: (method, _) async => fail(method),
        newKey: nextEditKey,
        openDoc: (_) => doc,
        currentDocument: () => doc,
        preview: (_) async =>
            fail('A single current file should apply locally'),
      );
      final requests = DesktopServerRequests(
        bridge: bridge,
        applier: () => applier,
      );
      expect(await requests.handle('workspace/applyEdit', {}), {
        'applied': true,
      });
      expect(doc.applied.single.single.text, 'new');
    },
  );
}
