import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/editorconfig.dart';
import 'package:krill_app/editor/intel/formatting.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/model/protocol.dart';

import '../fakes.dart';

class _Bridge extends FakeIntelBridge {
  (int, bool)? options;
  @override
  String rangeFormattingParams({
    required String path,
    required fx.Range range,
    required int tabSize,
    required bool insertSpaces,
  }) {
    options = (tabSize, insertSpaces);
    return '{}';
  }

  @override
  Future<List<fx.TextEdit>> parseTextEdits({required String response}) async =>
      [];
  @override
  Future<List<fx.Change>> textEditsToChanges({
    required List<fx.TextEdit> edits,
  }) async => const [fx.Change(text: 'formatted')];
}

void main() {
  for (final stale in [false, true]) {
    test(
      stale
          ? 'format_dropped_when_version_changed'
          : 'range_formatting_used_for_selection_and_applied_once',
      () async {
        final bridge = _Bridge();
        final doc = FakeIntelDocument()
          ..selection = const DocRange(Pos(0, 0), Pos(0, 2));
        final response = Completer<JsonObject>();
        final capture = Completer<String>();
        final client = LspClient(
          newKey: nextEditKey,
          call: (_, params) {
            capture.complete(params['method'] as String);
            return response.future;
          },
        );
        final caps = CapabilityRegistry();
        final status = LspStatusModel(
          client: client,
          caps: caps,
          bridge: bridge,
        );
        final model = FormattingController(
          doc: doc,
          bridge: bridge,
          client: client,
          caps: caps,
          status: status,
        );
        var changed = 0;
        final result = model.format(
          const EditorConfig(indentSize: 2, useTabs: true),
          onStale: () => changed++,
        );
        expect(await capture.future, 'textDocument/rangeFormatting');
        expect(bridge.options, (2, false));
        if (stale) doc.version++;
        response.complete({'result': []});
        await result;
        expect(changed, stale ? 1 : 0);
        expect(doc.applied, hasLength(stale ? 0 : 1));
        model.dispose();
        status.dispose();
        caps.dispose();
      },
    );
  }
}
