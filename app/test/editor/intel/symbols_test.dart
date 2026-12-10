import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/intel/symbols.dart';
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';
import 'package:krill_app/model/protocol.dart';

import '../fakes.dart';

const _pos = fx.Position(line: 0, character: 0);
const _range = fx.Range(start: _pos, end: _pos);
fx.Symbol _symbol(String name, [int depth = 0]) => fx.Symbol(
  name: name,
  kind: 'function',
  range: _range,
  selectionRange: _range,
  depth: depth,
);

LspServerStatus _server(
  String lang,
  String root, [
  LspServerState state = LspServerState.running,
]) => LspServerStatus(
  lang: lang,
  root: root,
  server: lang,
  pid: 1,
  footprintBytes: 0,
  state: state,
  lastUsed: DateTime(2026),
);

class _Bridge extends FakeIntelBridge {
  @override
  String documentParams({required String path}) => '{}';
  @override
  String workspaceSymbolParams({required String query}) =>
      jsonEncode({'query': query});
  @override
  Future<List<fx.Symbol>> parseSymbols({required String response}) async =>
      (jsonDecode(response)['result'] as List)
          .cast<String>()
          .map(_symbol)
          .toList();
}

void main() {
  test('document_entries_get_container_path_from_depth', () {
    final entries = documentSymbolEntries([
      _symbol('A'),
      _symbol('B', 1),
      _symbol('C', 2),
      _symbol('D', 1),
      _symbol('E'),
    ]);
    expect(entries.map((entry) => entry.container), [
      '',
      'A',
      'A › B',
      'A',
      '',
    ]);
  });

  test('workspace_targets_only_running_servers_under_space', () {
    final targets = workspaceTargets([
      _server('rust', '/p'),
      _server('go', '/p/child'),
      _server('c', '/p/remote', LspServerState.starting),
      _server('java', '/p2/outside'),
    ], '/p');
    expect(targets.map((target) => target.toJson()), [
      {'lang': 'rust', 'root': '/p'},
      {'lang': 'go', 'root': '/p/child'},
    ]);
  });

  testWidgets('document_mode_filters_locally_without_new_request', (
    tester,
  ) async {
    final bridge = _Bridge();
    final caps = CapabilityRegistry();
    var calls = 0;
    final client = LspClient(
      newKey: nextEditKey,
      call: (_, _) async {
        calls++;
        return {
          'result': ['beta', 'apple'],
        };
      },
    );
    final status = LspStatusModel(client: client, caps: caps, bridge: bridge);
    final model = SymbolPickerModel(
      mode: SymbolPickerMode.document,
      doc: FakeIntelDocument(),
      client: client,
      bridge: bridge,
      caps: caps,
      status: status,
      spacePath: '/p',
    );
    await tester.pump();
    model.update('app');
    expect(model.results.single.symbol.name, 'apple');
    expect(calls, 1);
    model.dispose();
    status.dispose();
    caps.dispose();
  });

  testWidgets('workspace_mode_debounces_150ms_and_cancels_previous', (
    tester,
  ) async {
    final bridge = _Bridge();
    final caps = CapabilityRegistry();
    final replies = <Completer<JsonObject>>[];
    var cancelled = 0;
    final client = LspClient(
      newKey: nextEditKey,
      call: (method, _) async {
        if (method == 'lsp.cancel') {
          cancelled++;
          return {};
        }
        final response = Completer<JsonObject>();
        replies.add(response);
        return response.future;
      },
    );
    final status = LspStatusModel(client: client, caps: caps, bridge: bridge)
      ..servers = [_server('rust', '/p'), _server('go', '/p')];
    final model = SymbolPickerModel(
      mode: SymbolPickerMode.workspace,
      doc: FakeIntelDocument(),
      client: client,
      bridge: bridge,
      caps: caps,
      status: status,
      spacePath: '/p',
    );
    await tester.pump(const Duration(milliseconds: 149));
    expect(replies, isEmpty);
    await tester.pump(const Duration(milliseconds: 1));
    expect(replies, hasLength(2));
    model.update('a');
    expect(cancelled, 2);
    replies[0].complete({
      'result': ['stale'],
    });
    replies[1].complete({'result': []});
    await tester.pump(const Duration(milliseconds: 150));
    replies[2].complete({
      'result': ['alpha'],
    });
    replies[3].complete({
      'result': ['alpine'],
    });
    await tester.pump();
    expect(model.results.map((item) => item.symbol.name), ['alpha', 'alpine']);
    model.dispose();
    status.dispose();
    caps.dispose();
  });
}
