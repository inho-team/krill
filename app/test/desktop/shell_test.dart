import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/desktop/pane_frame.dart';
import 'package:krill_app/desktop/rail.dart';
import 'package:krill_app/desktop/shell.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/terminal/terminal_pane.dart';

import 'desktop_fixture.dart';

void main() {
  testWidgets('blocked_row_focuses_pane', (tester) async {
    final machine = FakeDesktopMachine();
    await _show(tester, machine);
    expect(tester.widget<PaneFrame>(find.byType(PaneFrame)).term?.id, 1);
    await tester.tap(find.text('Needs Review'));
    await tester.pump();
    final frame = tester.widget<PaneFrame>(find.byType(PaneFrame));
    expect(frame.term?.id, 2);
    expect(frame.focused, isTrue);
  });

  testWidgets('phone_driving_blocks_input_until_take_back', (tester) async {
    final machine = FakeDesktopMachine();
    machine.update(
      const TermInfo(id: 1, size: TermSize(mode: SizeMode.phoneDriving)),
    );
    await _show(tester, machine);
    expect(
      tester.widget<TerminalPane>(find.byType(TerminalPane)).inputBlocked,
      isTrue,
    );
    await tester.tap(find.text('Take back'));
    await tester.pump();
    expect(
      machine.calls.singleWhere((entry) => entry.$1 == 'term.size.reclaim').$2,
      {'id': 1},
    );
    expect(
      tester.widget<TerminalPane>(find.byType(TerminalPane)).inputBlocked,
      isFalse,
    );
  });

  testWidgets('phone_sized_restore_all_calls_rpc', (tester) async {
    final machine = FakeDesktopMachine();
    machine.update(
      const TermInfo(id: 1, size: TermSize(mode: SizeMode.phoneSized)),
    );
    await _show(tester, machine);
    expect(
      tester.widget<TerminalPane>(find.byType(TerminalPane)).inputBlocked,
      isFalse,
    );
    await tester.tap(find.text('Restore all on this computer'));
    await tester.pump();
    expect(
      machine.calls.map((entry) => entry.$1),
      contains('term.size.restore_all'),
    );
  });

  testWidgets('exited_pane_shows_exit_and_does_not_attach', (tester) async {
    final machine = FakeDesktopMachine();
    machine.update(const TermInfo(id: 1, state: TermState.exited, exitCode: 7));
    await _show(tester, machine);
    expect(find.text('Done'), findsWidgets);
    expect(find.text('Exit code 7'), findsOneWidget);
    expect(machine.fake.attached, isEmpty);
  });

  testWidgets('daemon_restart_shows_badges_then_recovers', (tester) async {
    final machine = FakeDesktopMachine(true);
    await _show(tester, machine);
    machine.phaseTo(ConnectionPhase.reconnecting);
    await tester.pump();
    expect(find.text('Reconnecting…'), findsNWidgets(2));
    expect(find.byType(TerminalPane), findsNWidgets(2));
    machine.phaseTo(ConnectionPhase.live);
    await tester.pump();
    expect(find.text('Reconnecting…'), findsNothing);
  });

  testWidgets('narrow_window_collapses_to_rail', (tester) async {
    await _show(tester, FakeDesktopMachine(), width: 720);
    expect(tester.getSize(find.byType(DesktopRail)).width, 76);
  });

  testWidgets('blocked_toast_appears_once_per_transition', (tester) async {
    final machine = FakeDesktopMachine();
    await _show(tester, machine);
    expect(find.text('Needs you · Needs Review'), findsNothing);
    machine.update(
      const TermInfo(
        id: 2,
        label: 'Needs Review',
        agent: 'codex',
        status: AgentStatus.idle,
      ),
    );
    await tester.pump();
    machine.update(blockedFixtureTerm);
    await tester.pump();
    expect(find.text('Needs you · Needs Review'), findsOneWidget);
    machine.update(blockedFixtureTerm);
    await tester.pump();
    expect(find.text('Needs you · Needs Review'), findsOneWidget);
  });
}

Future<void> _show(
  WidgetTester tester,
  FakeDesktopMachine machine, {
  double width = 1280,
}) async {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = Size(width, 800);
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(machine.dispose);
  await tester.pumpWidget(KrillApp(home: DesktopShell(machine: machine)));
  await tester.pump();
}
