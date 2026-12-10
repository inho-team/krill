import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/code_actions.dart';
import 'package:krill_app/editor/diagnostics.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/edit_applier.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';

import '../fakes.dart';

const _finish = fx.CodeAction(
  title: 'Action',
  preferred: false,
  editJson: '{}',
  command: fx.Command(title: 'Run', command: 'finish', argumentsJson: '[]'),
  needsResolve: false,
  rawJson: '{}',
);

class _Bridge extends FakeIntelBridge {
  @override
  String executeCommandParams({
    required String command,
    required String argumentsJson,
  }) => '{}';
  @override
  Future<List<String>> workspaceEditNeedsBase({
    required String editJson,
  }) async => [];
  @override
  Future<List<fx.EditStep>> workspaceEditToSteps({
    required String editJson,
    required List<fx.PathBase> bases,
  }) async => const [
    fx.EditStep.create(
      path: '/p/new.rs',
      overwrite: false,
      ignoreIfExists: false,
    ),
  ];
}

void main() {
  test('menu_orders_preferred_quickfix_refactor_source', () {
    const actions = <fx.CodeAction>[
      fx.CodeAction(
        title: 'source',
        kind: 'source.organizeImports',
        preferred: false,
        needsResolve: false,
        rawJson: '{}',
      ),
      fx.CodeAction(
        title: 'refactor',
        kind: 'refactor',
        preferred: false,
        needsResolve: false,
        rawJson: '{}',
      ),
      fx.CodeAction(
        title: 'preferred',
        preferred: true,
        needsResolve: false,
        rawJson: '{}',
      ),
      fx.CodeAction(
        title: 'fix',
        kind: 'quickfix',
        preferred: false,
        needsResolve: false,
        rawJson: '{}',
      ),
    ];
    expect(orderedCodeActions(actions).map((action) => action.title), [
      'preferred',
      'fix',
      'refactor',
      'source',
    ]);
  });

  for (final cancelled in [false, true]) {
    test(
      cancelled
          ? 'cancelled_edit_skips_command'
          : 'edit_then_command_executes_in_order',
      () async {
        final bridge = _Bridge();
        final diagnostics = EditorDiagnostics(FakeDiagnosticsBackend());
        final caps = CapabilityRegistry();
        final methods = <String>[];
        final client = LspClient(
          newKey: nextEditKey,
          call: (_, args) async {
            methods.add(args['method'] as String);
            return {'result': null};
          },
        );
        final status = LspStatusModel(
          client: client,
          caps: caps,
          bridge: bridge,
        );
        final applier = EditApplier(
          bridge: bridge,
          newKey: nextEditKey,
          openDoc: (_) => null,
          call: (method, _) async {
            methods.add(method);
            return {'applied': true};
          },
          preview: (_) async => cancelled ? null : {0},
        );
        final controller = CodeActionsController(
          doc: FakeIntelDocument(),
          bridge: bridge,
          caps: caps,
          status: status,
          client: client,
          diagnostics: diagnostics,
          applier: applier,
          showMenu: (_) {},
          onOutcome: (_) {},
        );
        await controller.execute(_finish);
        expect(
          methods,
          cancelled
              ? ['fs.project_dir']
              : ['fs.project_dir', 'edit.apply', 'workspace/executeCommand'],
        );
        controller.dispose();
        status.dispose();
        caps.dispose();
        diagnostics.dispose();
      },
    );
  }
}
