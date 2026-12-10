import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/diagnostics.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_events.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';
import 'package:krill_app/model/protocol.dart';

import '../document_test.dart' show flush;
import '../fakes.dart';

class _ThrowingHandler implements ServerRequestHandler {
  @override
  Future<Object?> handle(String method, Object? params) async =>
      throw StateError(method);
}

void main() {
  late StreamController<JsonObject> events;
  late List<(String, JsonObject)> calls;
  late List<String> refreshMethods;
  late LspStatusModel status;
  void create({ServerRequestHandler requests = const NullServerRequests()}) {
    final diagnostics = EditorDiagnostics(FakeDiagnosticsBackend());
    final caps = CapabilityRegistry();
    events = StreamController<JsonObject>();
    calls = [];
    refreshMethods = [];
    final client = LspClient(
      newKey: nextEditKey,
      call: (method, args) async {
        calls.add((method, args));
        return method == 'lsp.status' ? {'servers': []} : {};
      },
    );
    status = LspStatusModel(
      client: client,
      caps: caps,
      bridge: FakeIntelBridge(),
    );
    final router = LspEventRouter(
      events: events.stream,
      client: client,
      diagnostics: diagnostics,
      requests: requests,
      status: status,
      onRefresh: (_, _, method) => refreshMethods.add(method),
    );
    addTearDown(() async {
      await router.close();
      await events.close();
      diagnostics.dispose();
      status.dispose();
      caps.dispose();
    });
  }

  test('unknown_server_request_with_token_replies_null', () async {
    create();
    events.add({'type': 'lsp', 'method': 'foo/bar', 'token': 't1'});
    await flush();
    expect(calls.single.$1, 'lsp.reply');
    expect(calls.single.$2, {'token': 't1', 'result': null});
  });

  test('handler_throw_still_replies_null', () async {
    create(requests: _ThrowingHandler());
    events.add({'type': 'lsp', 'method': 'foo/bar', 'token': 't1'});
    await flush();
    expect(calls.single.$2, {'token': 't1', 'result': null});
  });

  test('progress_end_clears_text_and_refreshes_status', () async {
    create();
    status.setVisible(true);
    events.add({
      'type': 'lsp',
      'lang': 'rust',
      'root': '/p',
      'method': r'$/progress',
      'params': {
        'value': {'kind': 'begin', 'title': 'Indexing', 'percentage': 42},
      },
    });
    await flush();
    expect(status.progress['rust|/p'], 'Indexing 42%');
    events.add({
      'type': 'lsp',
      'lang': 'rust',
      'root': '/p',
      'method': r'$/progress',
      'params': {
        'value': {'kind': 'end'},
      },
    });
    await flush();
    expect(status.progress, isEmpty);
    await Future<void>.delayed(const Duration(milliseconds: 1020));
    expect(calls.map((c) => c.$1), ['lsp.status', 'lsp.status']);
  });

  test('refresh_events_call_on_refresh', () async {
    create();
    const method = 'workspace/inlayHint/refresh';
    events.add({'type': 'doc', 'method': method, 'lang': 'rust', 'root': '/p'});
    events.add({'type': 'lsp', 'method': method, 'lang': 'rust', 'root': '/p'});
    await flush();
    expect(refreshMethods, [method]);
  });
}
