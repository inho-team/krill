import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/desktop/shell.dart';
import 'package:krill_app/desktop/side_panel.dart';
import 'package:krill_app/desktop/tab_row.dart';
import 'package:krill_app/editor/desktop/path_links.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/git/views.dart';
import 'package:krill_app/src/rust/api/session.dart';

import '../support/fake_scm.dart';
import 'desktop_fixture.dart';

void main() {
  testWidgets('files_path_matches_diff_path_for_windows_root', (tester) async {
    const space = Space(id: 'windows', path: r'C:\repo', name: 'Windows');
    String? opened;
    await tester.pumpWidget(
      KrillApp(
        home: SidePanel(
          kind: DesktopPanelKind.files,
          space: space,
          rpc: _noRpc,
          call: (_, _) async => {
            'entries': [
              {'name': 'file.rs', 'dir': false},
            ],
          },
          onOpenFile: (path) => opened = path,
          onClose: () {},
        ),
      ),
    );
    await tester.pump();
    await tester.tap(find.text('file.rs'));
    expect(opened, resolveEditorPath(space.path, 'file.rs'));
  });

  testWidgets('changes_empty_state_text', (tester) async {
    await tester.pumpWidget(
      KrillApp(
        home: SidePanel(
          kind: DesktopPanelKind.changes,
          space: _space,
          rpc: _scm().rpc,
          call: _fsList,
          onClose: () {},
        ),
      ),
    );
    await tester.pump();
    expect(find.text('No uncommitted changes'), findsOneWidget);
  });

  testWidgets('changes_opens_file_relative_to_reported_git_root', (
    tester,
  ) async {
    String? root;
    String? file;
    final scm = _scm()
      ..status = statusView(
        root: '/repo',
        branch: 'main',
        entries: [entryView('src/file.rs', '.', 'M')],
      );
    await tester.pumpWidget(
      KrillApp(
        home: SidePanel(
          kind: DesktopPanelKind.changes,
          space: _space,
          rpc: scm.rpc,
          call: _fsList,
          onClose: () {},
          onGitRoot: (value) => root = value,
          onOpenChange: (value) => file = value,
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('src/file.rs'));
    expect(root, '/repo');
    expect(file, 'src/file.rs');
  });

  for (final code in [-32014, -32003]) {
    testWidgets('changes_falls_back_to_fs_list_for_$code', (tester) async {
      final calls = <String>[];
      final scm = _scm();
      scm.session.reply<GitStatusView>(#gitStatus, (_) {
        calls.add('git.status');
        return RpcFailure(code, 'git');
      });
      await tester.pumpWidget(
        KrillApp(
          home: SidePanel(
            kind: DesktopPanelKind.changes,
            space: _space,
            rpc: scm.rpc,
            call: (method, _) async {
              calls.add(method);
              return {'entries': []};
            },
            onClose: () {},
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(calls, ['git.status', 'fs.list']);
      if (code == -32014) {
        expect(find.text('No uncommitted changes'), findsOneWidget);
      } else {
        expect(find.text('No uncommitted changes'), findsNothing);
        expect(find.byIcon(Icons.cancel_outlined), findsOneWidget);
      }
    });
  }

  testWidgets('missing_folder_error_text', (tester) async {
    await tester.pumpWidget(
      KrillApp(
        home: SidePanel(
          kind: DesktopPanelKind.files,
          space: _space,
          rpc: _noRpc,
          call: (_, _) async => throw const RpcFailure(-32016, 'not_found'),
          onClose: () {},
        ),
      ),
    );
    await tester.pump();
    expect(find.text('No folder'), findsWidgets);
  });

  testWidgets('panel_open_state_per_space', (tester) async {
    tester.view.devicePixelRatio = 1;
    tester.view.physicalSize = const Size(1280, 800);
    addTearDown(tester.view.resetDevicePixelRatio);
    addTearDown(tester.view.resetPhysicalSize);
    final machine = _TwoSpaces();
    addTearDown(machine.dispose);
    await tester.pumpWidget(KrillApp(home: DesktopShell(machine: machine)));
    await tester.pump();

    await tester.tap(find.text('Files'));
    await tester.pump();
    expect(
      tester.widget<SidePanel>(find.byType(SidePanel)).kind,
      DesktopPanelKind.files,
    );
    await tester.tap(find.text('Second space'));
    await tester.pump();
    expect(find.byType(SidePanel), findsNothing);
    await tester.tap(find.text('Source control'));
    await tester.pump();
    expect(
      tester.widget<SidePanel>(find.byType(SidePanel)).kind,
      DesktopPanelKind.changes,
    );
    await tester.tap(find.text('First space'));
    await tester.pump();
    expect(
      tester.widget<SidePanel>(find.byType(SidePanel)).kind,
      DesktopPanelKind.files,
    );
  });
}

const _space = Space(id: 'first', path: '/first', name: 'First space');

class _TwoSpaces extends FakeDesktopMachine {
  @override
  Layout get layout => const Layout(
    spaces: [
      _space,
      Space(id: 'second', path: '/second', name: 'Second space'),
    ],
  );

  final _typed = _scm();

  @override
  Future<T> rpc<T>(Future<T> Function(Session session) body) =>
      _typed.rpc(body);

  @override
  Future<JsonObject> call(String method, [JsonObject params = const {}]) =>
      _fsList(method, params);
}

/// A scripted daemon whose status is an empty, clean `main` branch.
FakeScm _scm() => FakeScm()..status = statusView(branch: 'main');

Future<JsonObject> _fsList(String method, JsonObject params) async => {
  'entries': [],
};

Future<T> _noRpc<T>(Future<T> Function(Session session) body) =>
    throw StateError('no typed calls expected');
