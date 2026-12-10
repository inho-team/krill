import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/desktop/shell.dart';
import 'package:krill_app/desktop/side_panel.dart';
import 'package:krill_app/desktop/tab_row.dart';
import 'package:krill_app/editor/desktop/path_links.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/model/protocol.dart';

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
          call: (_, _) async => {'entries': []},
          onClose: () {},
        ),
      ),
    );
    await tester.pump();
    expect(find.text('No uncommitted changes'), findsOneWidget);
  });

  testWidgets('missing_folder_error_text', (tester) async {
    await tester.pumpWidget(
      KrillApp(
        home: SidePanel(
          kind: DesktopPanelKind.files,
          space: _space,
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
    await tester.tap(find.text('Changes'));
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

  @override
  Future<JsonObject> call(
    String method, [
    JsonObject params = const {},
  ]) async => {'entries': [], 'branch': 'main'};
}
