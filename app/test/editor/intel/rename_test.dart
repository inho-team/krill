import 'package:flutter/foundation.dart' show VoidCallback;
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/rename.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/edit_applier.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';
import 'package:krill_app/editor/protocol.dart';

import '../fakes.dart';

class _Bridge extends FakeIntelBridge {
  fx.PrepareRename? prepare = const fx.PrepareRename(
    placeholder: 'placeholder',
  );
  int renamed = 0;
  final positions = <fx.Position>[];
  List<fx.EditStep> steps = [];
  @override
  String positionParams({
    required String path,
    required fx.Position position,
  }) => '{}';
  @override
  Future<fx.PrepareRename?> parsePrepareRename({
    required String response,
  }) async => prepare;
  @override
  String renameParams({
    required String path,
    required fx.Position position,
    required String newName,
  }) {
    renamed++;
    positions.add(position);
    return '{}';
  }

  @override
  Future<String?> parseRename({required String response}) async => '{}';
  @override
  Future<List<String>> workspaceEditNeedsBase({
    required String editJson,
  }) async => [];
  @override
  Future<List<fx.EditStep>> workspaceEditToSteps({
    required String editJson,
    required List<fx.PathBase> bases,
  }) async => steps;
}

void main() {
  late _Bridge bridge;
  late RenameFlow flow;
  late FakeIntelDocument doc;
  late List<String> inputs;
  late List<EditPreviewRequest> previews;
  late List<RenameMessage> messages;
  late VoidCallback again;
  late bool conflicts;
  setUp(() {
    doc = FakeIntelDocument()
      ..text = 'alpha'
      ..caret = const Pos(0, 2);
    bridge = _Bridge();
    inputs = [];
    previews = [];
    messages = [];
    conflicts = false;
    final caps = CapabilityRegistry();
    final client = LspClient(
      newKey: nextEditKey,
      call: (_, _) async => {'result': {}},
    );
    final status = LspStatusModel(client: client, caps: caps, bridge: bridge);
    final applier = EditApplier(
      bridge: bridge,
      newKey: nextEditKey,
      openDoc: (_) => doc,
      currentDocument: () => doc,
      call: (method, params) async => method == 'edit.apply'
          ? {
              'applied': !conflicts,
              'conflicts': [
                {'path': '/p/a.rs', 'reason': 'version'},
              ],
            }
          : {'dir': '/p'},
      preview: (request) async {
        previews.add(request);
        return {0};
      },
    );
    flow = RenameFlow(
      doc: doc,
      bridge: bridge,
      client: client,
      caps: caps,
      status: status,
      applier: applier,
      prompt: (initial, _) async {
        inputs.add(initial);
        return 'next';
      },
      onMessage: messages.add,
      onOutcome: (_, recompute) => again = recompute,
    );
    addTearDown(() {
      flow.cancel();
      status.dispose();
      caps.dispose();
    });
  });

  test('prepare_none_shows_cannot_rename', () async {
    bridge.prepare = null;
    await flow.start();
    expect(messages, [RenameMessage.cannotRename]);
    expect(inputs, isEmpty);
  });

  test('placeholder_prefills_input', () async {
    await flow.start();
    expect(inputs, ['placeholder']);
  });

  test('default_behavior_uses_caret_word', () async {
    bridge.prepare = const fx.PrepareRename();
    await flow.start();
    expect(inputs, ['alpha']);
  });

  test('single_file_applies_without_preview', () async {
    bridge.steps = [
      const fx.EditStep.text(
        path: '/p/a.rs',
        base: fx.Base.version(1),
        changes: [fx.Change(text: 'next')],
      ),
    ];
    await flow.start();
    expect(doc.applied.single.single.text, 'next');
    expect(previews, isEmpty);
  });

  test(
    'file_rename_in_edit_opens_preview_and_recompute_requests_again',
    () async {
      conflicts = true;
      bridge.steps = [
        const fx.EditStep.rename(
          from: '/p/a.rs',
          to: '/p/b.rs',
          overwrite: false,
          ignoreIfExists: false,
        ),
      ];
      await flow.start();
      expect(previews.single.steps.single, isA<fx.EditStep_Rename>());
      again();
      await Future<void>.delayed(Duration.zero);
      expect(bridge.renamed, 2);
    },
  );

  test('recompute_follows_the_original_identifier_across_edits', () async {
    conflicts = true;
    doc
      ..text = '  alpha beta'
      ..caret = const Pos(0, 4);
    bridge.steps = [
      const fx.EditStep.rename(
        from: '/p/a.rs',
        to: '/p/b.rs',
        overwrite: false,
        ignoreIfExists: false,
      ),
    ];
    await flow.start();
    doc
      ..text = '// header\n  alpha beta'
      ..caret = const Pos(1, 10);
    doc.revision++;
    doc.batches.add(
      const DocChangeBatch(
        [Change(range: DocRange(Pos(0, 0), Pos(0, 0)), text: '// header\n')],
        2,
        local: false,
      ),
    );
    await Future<void>.delayed(Duration.zero);
    again();
    await Future<void>.delayed(Duration.zero);
    expect(bridge.positions, const [
      fx.Position(line: 0, character: 4),
      fx.Position(line: 1, character: 4),
    ]);
    expect(inputs, ['placeholder']);
  });

  test(
    'recompute_prompts_again_when_the_original_identifier_was_replaced',
    () async {
      conflicts = true;
      bridge.prepare = const fx.PrepareRename();
      bridge.steps = [
        const fx.EditStep.rename(
          from: '/p/a.rs',
          to: '/p/b.rs',
          overwrite: false,
          ignoreIfExists: false,
        ),
      ];
      await flow.start();
      doc
        ..text = 'beta'
        ..caret = const Pos(0, 1);
      doc.revision++;
      doc.batches.add(
        const DocChangeBatch([Change(text: 'beta')], 2, local: false),
      );
      await Future<void>.delayed(Duration.zero);
      again();
      await Future<void>.delayed(Duration.zero);
      expect(inputs, ['alpha', 'beta']);
    },
  );
}
