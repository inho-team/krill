import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/hierarchy.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';
import 'package:krill_app/model/protocol.dart';

import '../fakes.dart';

const _zero = fx.Position(line: 0, character: 0);
const _range = fx.Range(start: _zero, end: _zero);
const _item = fx.HierarchyItem(
  name: 'root',
  kind: 'function',
  path: '/p/a.rs',
  range: _range,
  selectionRange: _range,
  rawJson: '{"item":"original"}',
);

class _Bridge extends FakeIntelBridge {
  String? followed;
  bool? incoming;
  @override
  String positionParams({
    required String path,
    required fx.Position position,
  }) => '{}';
  @override
  String hierarchyItemParams({required String itemJson}) {
    followed = itemJson;
    return itemJson;
  }

  @override
  Future<List<fx.HierarchyItem>> parseHierarchyItems({
    required String response,
  }) async => [_item];
  @override
  Future<List<fx.CallSite>> parseCalls({
    required String response,
    required bool incoming,
  }) async {
    this.incoming = incoming;
    return const [
      fx.CallSite(item: _item, ranges: [_range]),
    ];
  }
}

void main() {
  late _Bridge bridge;
  late List<JsonObject> requests;
  late HierarchyModel hierarchy;
  setUp(() {
    requests = [];
    bridge = _Bridge();
    final caps = CapabilityRegistry();
    final client = LspClient(
      newKey: nextEditKey,
      call: (method, args) async {
        requests.add(args);
        return {'result': []};
      },
    );
    final status = LspStatusModel(client: client, caps: caps, bridge: bridge);
    hierarchy = HierarchyModel(
      doc: FakeIntelDocument(),
      client: client,
      caps: caps,
      status: status,
      bridge: bridge,
    );
    addTearDown(() {
      hierarchy.dispose();
      status.dispose();
      caps.dispose();
    });
  });

  test('prepare_then_incoming_calls_lazy_and_raw_item', () async {
    await hierarchy.start(HierarchyKind.calls);
    expect(requests.single['method'], 'textDocument/prepareCallHierarchy');
    await hierarchy.expand(hierarchy.roots.single);
    expect(requests.last['method'], 'callHierarchy/incomingCalls');
    expect(bridge.followed, _item.rawJson);
    expect(bridge.incoming, isTrue);
  });

  test('recursive_item_marked_and_not_expandable', () async {
    await hierarchy.start(HierarchyKind.calls);
    await hierarchy.expand(hierarchy.roots.single);
    final child = hierarchy.roots.single.children!.single;
    expect(child.recursive, isTrue);
    await hierarchy.expand(child);
    expect(requests, hasLength(2));
  });

  test('flip_to_outgoing_requests_outgoing', () async {
    await hierarchy.start(HierarchyKind.calls);
    await hierarchy.expand(hierarchy.roots.single);
    hierarchy.flip();
    await Future<void>.delayed(Duration.zero);
    expect(requests.last['method'], 'callHierarchy/outgoingCalls');
    expect(bridge.incoming, isFalse);
  });

  test('type_hierarchy_supertypes_and_subtypes', () async {
    await hierarchy.start(HierarchyKind.types);
    await hierarchy.expand(hierarchy.roots.single);
    expect(requests.map((args) => args['method']), [
      'textDocument/prepareTypeHierarchy',
      'typeHierarchy/supertypes',
    ]);
    hierarchy.flip();
    await Future<void>.delayed(Duration.zero);
    expect(requests.last['method'], 'typeHierarchy/subtypes');
  });
}
