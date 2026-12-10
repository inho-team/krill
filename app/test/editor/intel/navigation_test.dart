import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/locations_view.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/intel/navigation.dart';
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:material_ui/material_ui.dart';

import '../fakes.dart';

const _position = fx.Position(line: 3, character: 2);
const _range = fx.Range(start: _position, end: _position);

class _Bridge extends FakeIntelBridge {
  List<fx.Location> locations = const [
    fx.Location(path: '/p/b.rs', range: _range),
  ];
  bool? declaration;
  @override
  String positionParams({
    required String path,
    required fx.Position position,
  }) => '{}';
  @override
  String referencesParams({
    required String path,
    required fx.Position position,
    required bool includeDeclaration,
  }) {
    declaration = includeDeclaration;
    return '{}';
  }

  @override
  Future<List<fx.Location>> parseLocations({required String response}) async =>
      locations;
}

class _Navigator implements EditorNavigator {
  (String, int?, int?)? opened;
  bool forbidden = false;
  @override
  Future<void> open(String path, {Pos? at}) async {
    if (forbidden) throw const RpcFailure(-1, 'fs_forbidden');
    opened = (path, at?.line, at?.character);
  }
}

void main() {
  late _Bridge bridge;
  late _Navigator navigator;
  late NavigationActions actions;
  late List<NavigationMessage> messages;
  late List<fx.Location> multiple;
  setUp(() {
    messages = [];
    multiple = [];
    bridge = _Bridge();
    navigator = _Navigator();
    final client = LspClient(
      newKey: nextEditKey,
      call: (_, _) async => {'result': []},
    );
    final caps = CapabilityRegistry();
    final status = LspStatusModel(client: client, caps: caps, bridge: bridge);
    actions = NavigationActions(
      client: client,
      caps: caps,
      status: status,
      bridge: bridge,
      navigator: navigator,
      doc: FakeIntelDocument(),
      onMessage: messages.add,
      onLocations: (_, hits) => multiple = hits,
    );
    addTearDown(() {
      actions.dispose();
      status.dispose();
      caps.dispose();
    });
  });

  test('single_definition_opens_directly_at_range_start', () async {
    await actions.goTo(LspFeature.definition);
    expect(navigator.opened, ('/p/b.rs', 3, 2));
  });

  test('location_outside_project_shows_message', () async {
    navigator.forbidden = true;
    await actions.goTo(LspFeature.definition);
    final l10n = lookupAppLocalizations(const Locale('en'));
    expect(
      navigationMessage(l10n, messages.single),
      'This file is outside the project',
    );
    expect(navigator.opened, isNull);
  });

  test('empty_result_shows_not_found_toast', () async {
    bridge.locations = [];
    await actions.goTo(LspFeature.definition);
    expect(messages.single, NavigationMessage.noResults);
  });

  test('references_exclude_declaration_and_group_multiple_results', () async {
    bridge.locations = const [
      fx.Location(path: '/p/a.rs', range: _range),
      fx.Location(path: '/p/b.rs', range: _range),
    ];
    await actions.findReferences();
    expect(bridge.declaration, isFalse);
    expect(multiple, bridge.locations);
    expect(navigator.opened, isNull);
  });

  test('preview_reads_first_50_files_only', () async {
    final reads = <String>[];
    final model = LocationsModel((method, params) async {
      reads.add(params['path'] as String);
      return {'text': 'a\nb\nc\npreview'};
    });
    model.setResults('sample', [
      for (var i = 0; i < 60; i++) fx.Location(path: '/p/$i.rs', range: _range),
    ]);
    await Future<void>.delayed(Duration.zero);
    expect(model.byFile, hasLength(60));
    expect(reads, hasLength(50));
    expect(model.preview('/p/0.rs', 3), 'preview');
    await model.load('/p/59.rs');
    expect(reads.last, '/p/59.rs');
    model.dispose();
  });
}
