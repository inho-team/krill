import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/signature_help.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/theme/tokens.dart';
import 'package:material_ui/material_ui.dart';

import '../fakes.dart';

const _example = fx.SignatureHelp(
  signatures: [
    fx.Signature(
      label: 'foo(value)',
      parameters: [fx.ParamRange(start: 4, end: 9)],
    ),
    fx.Signature(
      label: 'foo(other)',
      parameters: [fx.ParamRange(start: 4, end: 9)],
    ),
  ],
  activeSignature: 0,
  activeParameter: 0,
);

class _Bridge extends FakeIntelBridge {
  @override
  String positionParams({
    required String path,
    required fx.Position position,
  }) => '{}';
  @override
  Future<fx.SignatureHelp?> parseSignatureHelp({
    required String response,
  }) async => response.contains('null') ? null : _example;
}

class _Fixture {
  _Fixture() {
    final client = LspClient(
      newKey: nextEditKey,
      call: (method, args) async {
        if (method == 'lsp.request') {
          final response = Completer<JsonObject>();
          replies.add(response);
          return response.future;
        }
        if (method == 'lsp.cancel') cancelled++;
        return {};
      },
    );
    status = LspStatusModel(client: client, caps: caps, bridge: bridge);
    model = SignatureHelpController(
      client: client,
      caps: caps,
      bridge: bridge,
      status: status,
      doc: FakeIntelDocument(),
    );
  }

  final caps = CapabilityRegistry();
  final bridge = _Bridge();
  final replies = <Completer<JsonObject>>[];
  int cancelled = 0;
  late final LspStatusModel status;
  late final SignatureHelpController model;

  void dispose() {
    model.dispose();
    status.dispose();
    caps.dispose();
  }
}

void main() {
  testWidgets('paren_opens_signature_help_and_null_result_closes', (
    tester,
  ) async {
    final f = _Fixture();
    f.model.onUserInput('(');
    await tester.pump();
    f.replies.single.complete({'result': {}});
    await tester.pump();
    expect(f.model.state.value?.signature.label, 'foo(value)');
    f.model.onUserInput(',');
    await tester.pump();
    f.replies.last.complete({'result': null});
    await tester.pump();
    expect(f.model.state.value, isNull);
    f.dispose();
  });

  testWidgets('comma_rerequests_and_cancels_previous', (tester) async {
    final f = _Fixture();
    f.model.onUserInput('(');
    await tester.pump();
    f.model.onUserInput(',');
    await tester.pump();
    expect(f.replies, hasLength(2));
    expect(f.cancelled, 1);
    f.dispose();
  });

  testWidgets('user_selected_signature_kept_when_count_same', (tester) async {
    final f = _Fixture();
    f.model.triggerManually();
    await tester.pump();
    f.replies.single.complete({'result': {}});
    await tester.pump();
    expect(f.model.move(1, completionOpen: true), isFalse);
    expect(f.model.move(1, completionOpen: false), isTrue);
    f.model.triggerManually();
    await tester.pump();
    f.replies.last.complete({'result': {}});
    await tester.pump();
    expect(f.model.state.value?.selected, 1);
    f.dispose();
  });

  testWidgets('active_parameter_range_highlighted', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: SignaturePopup(state: SignatureState(_example, 0)),
        ),
      ),
    );
    final rich = tester
        .widgetList<Text>(find.byType(Text))
        .firstWhere((item) => item.textSpan?.toPlainText() == 'foo(value)');
    final span = (rich.textSpan as TextSpan).children!
        .cast<TextSpan>()
        .firstWhere((span) => span.text == 'value');
    expect(span.style?.color, KrillColors.accentBase);
    expect(span.style?.fontWeight, FontWeight.bold);
  });
}
