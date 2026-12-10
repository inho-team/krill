import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/model/protocol.dart';

void main() {
  const target = LspTarget.path('/p/a.rs');

  test('request_sends_request_id_target_method_params', () async {
    final client = LspClient(
      newKey: () => const EditKey('k1'),
      call: (method, params) async {
        expect(method, 'lsp.request');
        expect(params, {
          'request_id': 'k1',
          'target': {'path': '/p/a.rs'},
          'method': 'textDocument/hover',
          'params': {'position': 4},
        });
        return {
          'result': {'contents': []},
        };
      },
    );
    final request = client.request(
      target,
      'textDocument/hover',
      '{"position":4}',
    );
    expect(request.requestId, 'k1');
    expect(await request.response, '{"result":{"contents":[]}}');
  });

  test('workspace_target_wire_shape', () {
    expect(const LspTarget.workspace('go', '/r').toJson(), {
      'lang': 'go',
      'root': '/r',
    });
  });

  test('cancel_sends_lsp_cancel_only_while_pending', () async {
    final response = Completer<JsonObject>();
    final cancellations = <JsonObject>[];
    final client = LspClient(
      newKey: () => const EditKey('k1'),
      call: (method, args) async {
        if (method == 'lsp.request') return response.future;
        expect(method, 'lsp.cancel');
        cancellations.add(args);
        return {};
      },
    );
    final request = client.request(target, 'textDocument/hover', '{}');
    await request.cancel();
    await request.cancel();
    response.complete({'result': null});
    await request.response;
    await request.cancel();
    expect(cancellations, [
      {'request_id': 'k1'},
    ]);
  });

  Future<String> requestThatFails(RpcFailure failure) => LspClient(
    call: (_, _) async => throw failure,
    newKey: () => const EditKey('k1'),
  ).request(target, 'textDocument/hover', '{}').response;

  test('cancelled_error_maps_to_lsp_cancelled', () async {
    await expectLater(
      requestThatFails(const RpcFailure(-1, 'lsp_cancelled')),
      throwsA(isA<LspCancelled>()),
    );
  });

  test('not_installed_reads_install_from_data', () async {
    await expectLater(
      requestThatFails(
        const RpcFailure(
          -32003,
          'lsp_not_installed',
          data: {'install': 'pipx install basedpyright'},
        ),
      ),
      throwsA(
        isA<LspNotInstalled>().having(
          (e) => e.install,
          'install',
          'pipx install basedpyright',
        ),
      ),
    );
  });

  test('method_not_found_maps_to_not_supported', () async {
    await expectLater(
      requestThatFails(
        const RpcFailure(
          -1,
          'lsp_error',
          data: {
            'lsp': {'code': -32601},
          },
        ),
      ),
      throwsA(isA<LspMethodNotSupported>()),
    );
  });

  test('status_parses_server_state_and_capabilities', () async {
    final client = LspClient(
      newKey: () => const EditKey('k1'),
      call: (method, params) async => {
        'servers': [
          for (final state in [
            ...LspServerState.values.map((s) => s.name),
            'future',
          ])
            {
              'lang': 'rust',
              'root': '/p',
              'server': 'rust-analyzer',
              'pid': null,
              'footprint_bytes': 250,
              'state': state,
              'last_used': 100,
              'capabilities': {'hoverProvider': true},
            },
        ],
      },
    );
    final servers = await client.status();
    expect(servers.map((s) => s.state), LspServerState.values);
    expect(servers.first.server, 'rust-analyzer');
    expect(servers.first.pid, isNull);
    expect(servers.first.capabilitiesJson, '{"hoverProvider":true}');
  });
}
