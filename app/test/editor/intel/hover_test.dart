import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/editor_geometry.dart';
import 'package:krill_app/editor/desktop/intel/hover_controller.dart';
import 'package:krill_app/editor/diagnostics.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:material_ui/material_ui.dart';

import '../fakes.dart';

class _Geometry implements EditorGeometry {
  @override
  Pos positionAt(Offset global) => Pos(0, global.dx.toInt());
  @override
  final ValueNotifier<int> scroll = ValueNotifier(0);
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Bridge extends FakeIntelBridge {
  final positions = <fx.Position>[];
  @override
  String positionParams({required String path, required fx.Position position}) {
    positions.add(position);
    return '{}';
  }

  @override
  Future<fx.Hover?> parseHover({required String response}) async =>
      const fx.Hover(markdown: '**hover**');
}

class _Fixture {
  _Fixture() {
    final client = LspClient(
      newKey: nextEditKey,
      call: (method, args) async {
        if (method == 'lsp.request') {
          final response = Completer<JsonObject>();
          responses.add(response);
          return response.future;
        }
        if (method == 'lsp.cancel') cancellations++;
        return {};
      },
    );
    status = LspStatusModel(client: client, caps: caps, bridge: bridge);
    hover = HoverController(
      client: client,
      caps: caps,
      bridge: bridge,
      status: status,
      doc: doc,
      geometry: geometry,
      diagnostics: diagnostics,
    );
  }

  final doc = FakeIntelDocument()..text = 'alpha beta';
  final backend = FakeDiagnosticsBackend();
  late final diagnostics = EditorDiagnostics(backend);
  final geometry = _Geometry();
  final bridge = _Bridge();
  final caps = CapabilityRegistry();
  final responses = <Completer<JsonObject>>[];
  int cancellations = 0;
  late final LspStatusModel status;
  late final HoverController hover;

  void dispose() {
    hover.dispose();
    geometry.scroll.dispose();
    diagnostics.dispose();
    status.dispose();
    caps.dispose();
  }
}

void main() {
  testWidgets('pointer_rest_500ms_requests_hover_at_position', (tester) async {
    final f = _Fixture();
    f.hover.pointerMoved(const Offset(3, 49));
    await tester.pump(const Duration(milliseconds: 499));
    expect(f.responses, isEmpty);
    await tester.pump(const Duration(milliseconds: 1));
    expect(f.bridge.positions.single.character, 3);
    f.dispose();
  });

  testWidgets('hover_response_after_pointer_moved_is_dropped', (tester) async {
    final f = _Fixture();
    f.hover.pointerMoved(const Offset(3, 0));
    await tester.pump(hoverDelay);
    f.hover.pointerMoved(const Offset(8, 0));
    f.responses.single.complete({'result': {}});
    await tester.pump();
    expect(f.cancellations, 1);
    expect(f.hover.state.value, isNull);
    f.dispose();
  });

  testWidgets(
    'diagnostic_shown_even_without_hover_support_and_popup_keeps_it_open',
    (tester) async {
      final f = _Fixture();
      f.caps.markUnsupported('rust', LspFeature.hover);
      f.backend.byPath[f.doc.path] = [fakeDiagnostic(0, 0, 0, 4)];
      f.hover.pointerMoved(const Offset(2, 0));
      await tester.pump(hoverDelay);
      expect(f.responses, isEmpty);
      expect(f.hover.state.value?.diagnostics, hasLength(1));
      f.hover.pointerExited();
      await tester.pump(const Duration(milliseconds: 200));
      f.hover.popupEntered();
      await tester.pump(hoverHideGrace);
      expect(f.hover.state.value, isNotNull);
      f.dispose();
    },
  );
}
