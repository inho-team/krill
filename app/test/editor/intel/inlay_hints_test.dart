import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/editor_geometry.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/inlay_hints.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';

import '../fakes.dart';

class _Geometry implements EditorGeometry {
  @override
  final ValueNotifier<int> scroll = ValueNotifier(0);
  @override
  ({int first, int last}) get visibleLines => (first: 25, last: 29);
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Bridge extends FakeIntelBridge {
  fx.Range? requestRange;
  @override
  String rangeParams({required String path, required fx.Range range}) {
    requestRange = range;
    return '{}';
  }

  @override
  Future<List<fx.InlayHint>> parseInlayHints({
    required String response,
  }) async => [];
}

void main() {
  testWidgets('inlay_requests_visible_range_plus_20_lines_debounced', (
    tester,
  ) async {
    final doc = FakeIntelDocument()..text = List.filled(80, 'line').join('\n');
    final bridge = _Bridge();
    final geometry = _Geometry();
    var requests = 0;
    final client = LspClient(
      newKey: nextEditKey,
      call: (_, _) async {
        requests++;
        return {'result': []};
      },
    );
    final caps = CapabilityRegistry();
    final status = LspStatusModel(client: client, caps: caps, bridge: bridge);
    final hints = InlayHintsController(
      doc: doc,
      geometry: geometry,
      bridge: bridge,
      client: client,
      caps: caps,
      status: status,
    );
    await tester.pump(const Duration(milliseconds: 299));
    expect(requests, 0);
    await tester.pump(const Duration(milliseconds: 1));
    expect(requests, 1);
    expect(bridge.requestRange?.start.line, 5);
    expect(bridge.requestRange?.end.line, 49);
    expect(bridge.requestRange?.end.character, 4);
    hints.refresh();
    await tester.pump();
    expect(requests, 2);
    hints.dispose();
    geometry.scroll.dispose();
    status.dispose();
    caps.dispose();
  });
}
