import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/run_gutter.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/editor/run/run_launcher.dart';
import 'package:krill_app/editor/run/run_targets_model.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/layout_editor.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:material_ui/material_ui.dart';

import '../fakes.dart';

const _target = fx.RunTarget(
  line: 0,
  kind: 'test',
  name: 'suite::smoke',
  command: 'cargo test suite::smoke -- --exact',
  cwd: '/p/sub',
);
const _space = Space(id: 's1', path: '/p', name: 'Project');

class _Bridge extends FakeIntelBridge {
  List<fx.RunTarget> targets = [_target];
  final invocations =
      <(String, String, String, String, String, List<fx.RunTemplate>)>[];
  @override
  Future<List<fx.RunTarget>> runTargets({
    required String lang,
    required String path,
    required String root,
    required String cwd,
    required String text,
    required List<fx.RunTemplate> templates,
  }) async {
    invocations.add((lang, path, root, cwd, text, templates));
    return targets;
  }
}

void main() {
  testWidgets(
    'project_dir_and_settings_requested_once_and_passed_then_recomputed',
    (tester) async {
      final doc = FakeIntelDocument()..text = 'test';
      final bridge = _Bridge();
      final calls = <String>[];
      final model = RunTargetsModel(
        doc: doc,
        bridge: bridge,
        root: _space.path,
        call: (method, args) async {
          calls.add(method);
          return switch (method) {
            'fs.project_dir' => {'dir': '/p/sub'},
            'editor.settings' => {
              'run_templates': [
                {'lang': 'rust', 'test': 'sample'},
              ],
            },
            _ => throw StateError(method),
          };
        },
      );
      await tester.pump();
      expect(calls, ['fs.project_dir', 'editor.settings']);
      final first = bridge.invocations.single;
      expect(
        (first.$1, first.$2, first.$3, first.$4, first.$5),
        ('rust', '/p/a.rs', '/p', '/p/sub', 'test'),
      );
      expect(first.$6.single.test, 'sample');
      expect(model.byLine[0]!.single, _target);
      doc.text = 'updated';
      doc.batches.add(
        const DocChangeBatch([Change(text: 'updated')], 2, local: true),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 499));
      expect(bridge.invocations, hasLength(1));
      await tester.pump(const Duration(milliseconds: 1));
      expect(bridge.invocations, hasLength(2));
      expect(bridge.invocations.last.$5, 'updated');
      expect(calls, hasLength(2));
      model.dispose();
      doc.batches.close();
    },
  );

  testWidgets('project_and_settings_failures_use_space_and_defaults', (
    tester,
  ) async {
    final bridge = _Bridge();
    final model = RunTargetsModel(
      doc: FakeIntelDocument(),
      bridge: bridge,
      root: _space.path,
      call: (method, args) async => throw const RpcFailure(-1, 'not_found'),
    );
    await tester.pump();
    expect(bridge.invocations.single.$4, '/p');
    expect(bridge.invocations.single.$6, isEmpty);
    model.dispose();
  });

  test(
    'launch_calls_run_with_shell_wrapped_command_and_target_cwd_and_adds_tab',
    () async {
      final calls = <(String, JsonObject)>[];
      Future<JsonObject> call(String method, JsonObject args) async {
        calls.add((method, args));
        return method == 'run'
            ? {'id': 42}
            : {'rev': 2, 'spaces': args['spaces']};
      }

      String? activated;
      final layout = LayoutEditor(
        current: () => const Layout(rev: 1, spaces: [_space]),
        call: call,
      );
      final term = await launchRunTarget(
        target: _target,
        space: _space,
        call: call,
        layout: layout,
        onActivate: (id) => activated = id,
      );
      expect(term, 42);
      final request = calls.first.$2;
      expect(request['argv'], [
        '/bin/sh',
        '-c',
        _target.command + r'; exec "${SHELL:-/bin/sh}" -l',
      ]);
      expect(request['cwd'], '/p/sub');
      final saved = Layout.fromJson({
        'rev': 2,
        'spaces': calls.last.$2['spaces'],
      });
      final tab = saved.spaces.single.tabs.single;
      expect(
        (tab.id, tab.root.panes.single.term, tab.title),
        (activated, 42, '▶ suite::smoke'),
      );
    },
  );

  test('layout_conflict_keeps_terminal_and_shows_toast', () async {
    var conflict = 0;
    final methods = <String>[];
    final current = const Layout(rev: 1, spaces: [_space]);
    final layout = LayoutEditor(
      current: () => current,
      call: (method, params) async {
        methods.add(method);
        if (method == 'layout.get') return current.toJson();
        throw const RpcFailure(-32009, 'layout_conflict');
      },
    );
    final id = await launchRunTarget(
      target: _target,
      space: _space,
      layout: layout,
      onConflict: () => conflict++,
      call: (method, _) async {
        methods.add(method);
        return {'id': 9};
      },
    );
    expect(id, 9);
    expect(conflict, 1);
    expect(methods, ['run', 'layout.set', 'layout.get', 'layout.set']);
  });

  testWidgets('two_targets_on_line_open_menu', (tester) async {
    const other = fx.RunTarget(
      line: 0,
      kind: 'main',
      name: 'demo',
      command: 'cargo run',
      cwd: '/p',
    );
    final bridge = _Bridge()..targets = [_target, other];
    final model = RunTargetsModel(
      doc: FakeIntelDocument(),
      bridge: bridge,
      root: _space.path,
      call: (_, _) async => {},
    );
    final run = <fx.RunTarget>[];
    final column = runGutterColumn(model, run.add);
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: Center(
            child: Builder(builder: (context) => column.build(context, 0)!),
          ),
        ),
      ),
    );
    await tester.pump();
    await tester.tap(find.byIcon(Icons.play_arrow));
    await tester.pumpAndSettle();
    expect(run, isEmpty);
    await tester.tap(find.text('Run: demo'));
    await tester.pumpAndSettle();
    expect(run, [other]);
    await tester.pumpWidget(const SizedBox());
    model.dispose();
  });

  testWidgets('empty_command_disabled_with_hint', (tester) async {
    const noCommand = fx.RunTarget(
      line: 0,
      kind: 'main',
      name: 'main',
      command: '',
      cwd: '/p',
    );
    final bridge = _Bridge()..targets = [noCommand];
    final model = RunTargetsModel(
      doc: FakeIntelDocument()..editable = false,
      bridge: bridge,
      root: _space.path,
      call: (_, _) async => {},
    );
    final run = <fx.RunTarget>[];
    final column = runGutterColumn(model, run.add);
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: Center(
            child: Builder(builder: (context) => column.build(context, 0)!),
          ),
        ),
      ),
    );
    await tester.pump();
    expect(
      find.byTooltip('No run command is configured for this language'),
      findsOneWidget,
    );
    await tester.tap(find.byIcon(Icons.play_arrow), warnIfMissed: false);
    expect(run, isEmpty);
    await tester.pumpWidget(const SizedBox());
    model.dispose();
  });
}
