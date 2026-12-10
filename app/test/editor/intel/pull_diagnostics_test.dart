import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/diagnostics.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/pull_diagnostics.dart';
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/model/protocol.dart';

import '../fakes.dart';

class _Bridge extends FakeIntelBridge {
  @override
  String documentDiagnosticParams({
    required String path,
    String? previousResultId,
  }) => jsonEncode({'path': path, 'previousResultId': previousResultId});
}

void main() {
  testWidgets('pull_requests_after_400ms_with_stored_result_id', (
    tester,
  ) async {
    final doc = FakeIntelDocument();
    final bridge = _Bridge();
    final caps = CapabilityRegistry();
    final backend = FakeDiagnosticsBackend()..previousId = 'old';
    final diagnostics = EditorDiagnostics(backend);
    final requests = <JsonObject>[];
    final client = LspClient(
      newKey: nextEditKey,
      call: (method, args) async {
        if (method == 'lsp.request') requests.add(args);
        return {
          'result': {'kind': 'unchanged', 'resultId': 'old'},
        };
      },
    );
    final status = LspStatusModel(client: client, caps: caps, bridge: bridge);
    final pull = PullDiagnostics(
      doc: doc,
      bridge: bridge,
      caps: caps,
      client: client,
      status: status,
      diagnostics: diagnostics,
    );
    await tester.pump();
    expect(requests, isEmpty);
    caps.updateFrom([
      LspServerStatus(
        lang: 'rust',
        root: '/p',
        server: 'rust-analyzer',
        pid: 1,
        footprintBytes: 0,
        state: LspServerState.running,
        lastUsed: DateTime(2026),
        capabilitiesJson: '{"diagnosticProvider":{}}',
      ),
    ], bridge);
    await tester.pump();
    expect(requests, hasLength(1));
    doc.batches.add(const DocChangeBatch([Change(text: 'y')], 2, local: true));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 399));
    expect(requests, hasLength(1));
    await tester.pump(const Duration(milliseconds: 1));
    expect(requests.last['method'], 'textDocument/diagnostic');
    expect(requests.last['params'], {
      'path': doc.path,
      'previousResultId': 'old',
    });
    expect(
      backend.lastPull,
      '{"result":{"kind":"unchanged","resultId":"old"}}',
    );
    pull.refresh();
    await tester.pump();
    expect(requests, hasLength(3));
    pull.dispose();
    status.dispose();
    caps.dispose();
    diagnostics.dispose();
    await doc.batches.close();
  });
}
