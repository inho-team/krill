import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/diagnostics.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/intel/line_decorations.dart';
import 'package:krill_app/editor/intel/semantic_controller.dart';
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:material_ui/material_ui.dart';

import '../fakes.dart';

class _Bridge extends FakeIntelBridge {
  String? lastId;
  bool rejectDelta = false;
  @override
  String documentParams({required String path}) => '{}';
  @override
  String semanticTokensDeltaParams({
    required String path,
    required String previousResultId,
  }) {
    lastId = previousResultId;
    return '{}';
  }

  @override
  Future<fx.SemanticTokens?> parseSemanticTokens({
    required String response,
    required List<int> previous,
  }) async {
    if (rejectDelta && previous.isNotEmpty) {
      throw const fx.IntelBridgeError('lsp', 'bad_semantic_delta', '');
    }
    return fx.SemanticTokens(
      resultId: 'base',
      data: Uint32List.fromList([1, 2, 3]),
    );
  }

  @override
  Future<List<fx.LineSpans>> decodeSemantic({
    required fx.SemanticLegend legend,
    required List<int> data,
  }) async => const [
    fx.LineSpans(line: 0, spans: [fx.Span(start: 0, end: 2, kind: 'function')]),
  ];
}

void main() {
  testWidgets(
    'semantic_full_then_delta_falls_back_once_and_edited_line_clears',
    (tester) async {
      final doc = FakeIntelDocument()..text = 'fn test() {}';
      final methods = <String>[];
      final bridge = _Bridge()
        ..legend = const fx.SemanticLegend(
          lang: 'rust',
          tokenTypes: ['function'],
          tokenModifiers: [],
        )
        ..rejectDelta = true;
      final caps = CapabilityRegistry();
      final client = LspClient(
        newKey: nextEditKey,
        call: (_, args) async {
          methods.add(args['method'] as String);
          return {'result': {}};
        },
      );
      final status = LspStatusModel(client: client, caps: caps, bridge: bridge);
      final diagnostic = EditorDiagnostics(FakeDiagnosticsBackend());
      final decor = IntelDecorations(
        doc: doc,
        diagnostics: diagnostic,
        syntax: const {'function': TextStyle(color: Colors.red)},
      );
      final semantic = SemanticTokensController(
        doc: doc,
        bridge: bridge,
        caps: caps,
        decorations: decor,
        client: client,
        status: status,
      );
      await tester.pump();
      expect(methods, isEmpty);
      caps.updateFrom([
        LspServerStatus(
          lang: 'rust',
          root: '/p',
          server: 'rust-analyzer',
          pid: 1,
          footprintBytes: 0,
          state: LspServerState.running,
          lastUsed: DateTime(2026),
          capabilitiesJson:
              '{"semanticTokensProvider":{"full":{"delta":true}}}',
        ),
      ], bridge);
      await tester.pump();
      expect(decor.extraFor(0), hasLength(1));
      doc.batches.add(
        const DocChangeBatch(
          [Change(range: DocRange(Pos(0, 0), Pos(0, 1)), text: 'f')],
          2,
          local: true,
        ),
      );
      await tester.pump();
      expect(decor.extraFor(0), isEmpty);
      await tester.pump(const Duration(milliseconds: 500));
      expect(bridge.lastId, 'base');
      expect(methods, [
        'textDocument/semanticTokens/full',
        'textDocument/semanticTokens/full/delta',
        'textDocument/semanticTokens/full',
      ]);
      semantic.dispose();
      decor.dispose();
      diagnostic.dispose();
      status.dispose();
      caps.dispose();
    },
  );
}
