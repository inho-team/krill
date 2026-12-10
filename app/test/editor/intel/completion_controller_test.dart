import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/completion_controller.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/model/protocol.dart';

import '../fakes.dart';

class _Bridge extends FakeIntelBridge {
  fx.TextEdit? edit;

  @override
  String completionParams({
    required String path,
    required fx.Position position,
    String? trigger,
  }) => jsonEncode({
    'path': path,
    'column': position.character,
    'trigger': trigger,
  });

  @override
  Future<fx.CompletionList> parseCompletion({required String response}) async {
    final json = jsonDecode(response)['result'] as Map;
    return fx.CompletionList(
      incomplete: json['incomplete'] == true,
      items: [
        for (final label in (json['labels'] as List).cast<String>())
          fx.CompletionItem(
            label: label,
            insertText: label,
            isSnippet: false,
            edit: edit,
            additionalEdits: const [],
            sortText: label,
            filterText: label,
            preselect: false,
            rawJson: jsonEncode({'label': label}),
          ),
      ],
    );
  }

  @override
  Future<List<fx.Change>> textEditsToChanges({
    required List<fx.TextEdit> edits,
  }) async => [
    for (final edit in edits) fx.Change(range: edit.range, text: edit.newText),
  ];
}

class _Fixture {
  _Fixture() {
    caps.markUnsupported('rust', LspFeature.completionResolve);
    client = LspClient(
      newKey: nextEditKey,
      call: (method, params) async {
        if (method == 'lsp.request') {
          requests.add(params);
          final response = Completer<JsonObject>();
          responses.add(response);
          return response.future;
        }
        if (method == 'lsp.cancel') {
          cancelled.add(params['request_id'] as String);
        }
        return {};
      },
    );
    status = LspStatusModel(client: client, caps: caps, bridge: bridge);
    controller = CompletionController(
      client: client,
      caps: caps,
      status: status,
      bridge: bridge,
      doc: doc,
    );
  }

  final doc = FakeIntelDocument();
  final bridge = _Bridge();
  final caps = CapabilityRegistry();
  final requests = <JsonObject>[];
  final responses = <Completer<JsonObject>>[];
  final cancelled = <String>[];
  late final LspClient client;
  late final LspStatusModel status;
  late final CompletionController controller;

  void result(int index, List<String> labels, {bool incomplete = false}) =>
      responses[index].complete({
        'result': {'labels': labels, 'incomplete': incomplete},
      });

  void dispose() {
    controller.dispose();
    status.dispose();
    caps.dispose();
  }
}

void main() {
  testWidgets('new_request_cancels_previous', (tester) async {
    final f = _Fixture();
    f.controller.triggerManually();
    await tester.pump();
    f.controller.triggerManually();
    await tester.pump();
    expect(f.cancelled, [f.requests.first['request_id']]);
    f.dispose();
  });

  testWidgets('stale_completion_for_previous_generation_dropped', (
    tester,
  ) async {
    final f = _Fixture();
    f.controller.triggerManually();
    await tester.pump();
    f.controller.triggerManually();
    await tester.pump();
    f.result(1, ['current']);
    await tester.pump();
    f.result(0, ['old']);
    await tester.pump();
    expect(f.controller.state.value!.items.single.label, 'current');
    f.dispose();
  });

  testWidgets('response_after_document_switch_dropped', (tester) async {
    final f = _Fixture();
    f.controller.triggerManually();
    await tester.pump();
    f.doc.path = '/p/b.rs';
    f.result(0, ['old']);
    await tester.pump();
    expect(f.controller.state.value, isNull);
    f.dispose();
  });

  testWidgets('identifier_typing_debounced_120ms', (tester) async {
    final f = _Fixture();
    f.controller.onUserInput('a');
    await tester.pump(const Duration(milliseconds: 50));
    f.controller.onUserInput('b');
    await tester.pump(const Duration(milliseconds: 50));
    f.controller.onUserInput('c');
    await tester.pump(const Duration(milliseconds: 119));
    expect(f.requests, isEmpty);
    await tester.pump(const Duration(milliseconds: 1));
    expect(f.requests, hasLength(1));
    f.dispose();
  });

  testWidgets('complete_list_filters_locally_without_new_request', (
    tester,
  ) async {
    final f = _Fixture();
    f.controller.triggerManually();
    await tester.pump();
    f.result(0, ['abc', 'xyz']);
    await tester.pump();
    f.doc
      ..text = 'a'
      ..caret = const Pos(0, 1);
    f.doc.revision++;
    f.controller.onUserInput('a');
    await tester.pump(const Duration(milliseconds: 150));
    expect(f.requests, hasLength(1));
    expect(f.controller.state.value!.items.single.label, 'abc');
    f.dispose();
  });

  testWidgets('tab_extends_range_to_identifier_end', (tester) async {
    final f = _Fixture();
    f.doc
      ..text = 'aBcd'
      ..caret = const Pos(0, 1);
    f.controller.triggerManually();
    await tester.pump();
    f.result(0, ['alpha']);
    await tester.pump();
    await f.controller.accept(replace: true);
    expect(f.doc.applied.single.single.range!.end.character, 4);
    f.dispose();
  });

  testWidgets('enter_replaces_the_typed_prefix_and_keeps_the_suffix', (
    tester,
  ) async {
    final f = _Fixture();
    addTearDown(f.dispose);
    f.doc
      ..text = 'priSuffix'
      ..caret = const Pos(0, 3);
    f.bridge.edit = const fx.TextEdit(
      range: fx.Range(
        start: fx.Position(line: 0, character: 0),
        end: fx.Position(line: 0, character: 3),
      ),
      newText: 'println!',
    );
    f.controller.triggerManually();
    await tester.pump();
    f.result(0, ['println!']);
    await tester.pump();
    f.doc
      ..text = 'prinSuffix'
      ..caret = const Pos(0, 4);
    f.doc.revision++;
    f.controller.onUserInput('n');
    await f.controller.accept(replace: false);
    final change = f.doc.applied.single.single;
    expect(change.range!.end.character, 4);
    expect(change.text, 'println!');
    expect(f.requests, hasLength(1));
  });
}
