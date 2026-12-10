import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/edit_applier.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/model/protocol.dart';

import '../fakes.dart';

const pos = fx.Position(line: 0, character: 0);
const range = fx.Range(start: pos, end: pos);
const change = fx.Change(range: range, text: 'x');

class _Bridge extends FakeIntelBridge {
  List<String> requiredPaths = [];
  List<fx.PathBase>? seen;
  List<fx.EditStep> Function(List<fx.PathBase>) build = (_) => [];
  @override
  Future<List<String>> workspaceEditNeedsBase({
    required String editJson,
  }) async => requiredPaths;
  @override
  Future<List<fx.EditStep>> workspaceEditToSteps({
    required String editJson,
    required List<fx.PathBase> bases,
  }) async {
    seen = bases;
    return build(bases);
  }
}

void main() {
  late _Bridge bridge;
  late EditApplier applier;
  late FakeIntelDocument doc;
  late List<JsonObject> sent;
  late EditPreviewRequest? shown;
  late Set<int>? selected;
  late bool forbidden, conflict;
  setUp(() {
    doc = FakeIntelDocument()..version = 7;
    bridge = _Bridge();
    sent = [];
    shown = null;
    selected = {0, 1, 2};
    forbidden = false;
    conflict = false;
    applier = EditApplier(
      bridge: bridge,
      newKey: nextEditKey,
      openDoc: (path) => path == doc.path ? doc : null,
      currentDocument: () => doc,
      call: (method, args) async => switch (method) {
        'fs.read' when forbidden => throw const RpcFailure(-1, 'fs_forbidden'),
        'fs.read' => {'text': 'disk', 'hash': 'base'},
        'fs.project_dir' => {'dir': '/p'},
        'edit.apply' => _apply(sent, args, conflict),
        _ => throw StateError(method),
      },
      preview: (request) async {
        shown = request;
        return selected;
      },
    );
  });

  test('needs_base_filled_with_version_for_open_and_hash_for_others', () async {
    bridge.requiredPaths = ['/p/a.rs', '/p/b.rs'];
    bridge.build = (bases) => [
      for (final entry in bases)
        fx.EditStep.text(path: entry.path, base: entry.base, changes: [change]),
    ];
    await applier.apply('{}');
    expect(bridge.seen!.map((entry) => entry.base), [
      const fx.Base.version(7),
      const fx.Base.hash('base'),
    ]);
    expect(shown?.before['/p/b.rs'], 'disk');
    expect(
      sent.single['steps'],
      bridge.build(bridge.seen!).map(fx.editStepToJson).toList(),
    );
  });

  test('current_doc_only_applies_locally_as_one_undo', () async {
    bridge.requiredPaths = [doc.path];
    bridge.build = (bases) => [
      fx.EditStep.text(
        path: doc.path,
        base: bases.single.base,
        changes: const [change],
      ),
    ];
    expect(await applier.apply('{}'), isA<EditApplied>());
    expect(doc.applied.single.single.text, 'x');
    expect(sent, isEmpty);
    expect(shown, isNull);
  });

  test('forbidden_file_in_preview_blocks_apply', () async {
    forbidden = true;
    bridge.requiredPaths = ['/outside/b.rs'];
    bridge.build = (bases) => [
      fx.EditStep.text(
        path: bases.single.path,
        base: bases.single.base,
        changes: const [change],
      ),
    ];
    expect(await applier.apply('{}'), isA<EditBlocked>());
    expect(shown?.blocked.single, (
      path: '/outside/b.rs',
      reason: 'fs_forbidden',
    ));
    expect(sent, isEmpty);
  });

  test('file_operations_shown_and_sent', () async {
    final steps = [
      const fx.EditStep.create(
        path: '/p/x.rs',
        overwrite: false,
        ignoreIfExists: false,
      ),
      const fx.EditStep.rename(
        from: '/p/x.rs',
        to: '/p/y.rs',
        overwrite: false,
        ignoreIfExists: false,
      ),
      const fx.EditStep.delete(
        path: '/p/y.rs',
        recursive: false,
        ignoreIfNotExists: false,
      ),
    ];
    bridge.build = (_) => steps;
    selected = {};
    await applier.apply('{}');
    expect(shown?.steps, steps);
    expect(sent.single['steps'], steps.map(fx.editStepToJson).toList());
  });

  test('unchecked_file_excluded_from_edit_apply', () async {
    bridge.requiredPaths = ['/p/b.rs', '/p/c.rs'];
    bridge.build = (bases) => [
      for (final entry in bases)
        fx.EditStep.text(path: entry.path, base: entry.base, changes: [change]),
    ];
    selected = {1};
    conflict = true;
    final result = await applier.apply('{}') as EditConflicts;
    expect(result.issues.single.path, '/p/c.rs');
    expect((sent.single['steps'] as List).single['path'], '/p/c.rs');
  });

  test('bridge_error_maps_to_invalid_outcome', () async {
    bridge.build = (_) => throw const fx.IntelBridgeError(
      'lsp',
      'unsupported_uri',
      'file:///...',
    );
    final result = await applier.apply('{}') as InvalidEdit;
    expect(result.code, 'unsupported_uri');
    expect(sent, isEmpty);
  });

  test('preview_snippet_uses_line_diff_colors', () {
    final lines = previewLines('abc\nrest', [change]);
    expect(lines.where((line) => line.removed).single.text, 'abc');
    expect(lines.where((line) => line.added).single.text, 'xabc');
  });
}

JsonObject _apply(List<JsonObject> sent, JsonObject args, bool conflict) {
  sent.add(args);
  return {
    'applied': !conflict,
    'conflicts': [
      if (conflict) {'path': '/p/c.rs', 'reason': 'hash'},
    ],
  };
}
