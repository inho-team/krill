import 'dart:async';
import 'dart:typed_data';

import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/desktop/pane_frame.dart';
import 'package:krill_app/desktop/rail.dart';
import 'package:krill_app/desktop/shell.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/session.dart';
import 'package:krill_app/src/rust/api/terminal.dart';
import 'package:krill_app/terminal/terminal_pane.dart';

void main() {
  testWidgets('blocked_row_focuses_pane', (tester) async {
    final machine = _Machine();
    await _show(tester, machine);
    expect(tester.widget<PaneFrame>(find.byType(PaneFrame)).term?.id, 1);
    await tester.tap(find.text('Needs Review'));
    await tester.pump();
    final frame = tester.widget<PaneFrame>(find.byType(PaneFrame));
    expect(frame.term?.id, 2);
    expect(frame.focused, isTrue);
  });

  testWidgets('phone_driving_blocks_input_until_take_back', (tester) async {
    final machine = _Machine();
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
    final machine = _Machine();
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
    final machine = _Machine();
    machine.update(const TermInfo(id: 1, state: TermState.exited, exitCode: 7));
    await _show(tester, machine);
    expect(find.text('Done'), findsWidgets);
    expect(find.text('Exit code 7'), findsOneWidget);
    expect(machine.fake.attached, isEmpty);
  });

  testWidgets('daemon_restart_shows_badges_then_recovers', (tester) async {
    final machine = _Machine(true);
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
    await _show(tester, _Machine(), width: 720);
    expect(tester.getSize(find.byType(DesktopRail)).width, 76);
  });

  testWidgets('blocked_toast_appears_once_per_transition', (tester) async {
    final machine = _Machine();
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
    machine.update(_blocked);
    await tester.pump();
    expect(find.text('Needs you · Needs Review'), findsOneWidget);
    machine.update(_blocked);
    await tester.pump();
    expect(find.text('Needs you · Needs Review'), findsOneWidget);
  });
}

Future<void> _show(
  WidgetTester tester,
  _Machine machine, {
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

const _blocked = TermInfo(
  id: 2,
  label: 'Needs Review',
  agent: 'codex',
  status: AgentStatus.blocked,
);

class _Machine extends MachineState {
  _Machine([this._split = false])
    : super(open: () => throw UnimplementedError());

  final bool _split;
  final fake = _FakeSession();
  final calls = <(String, JsonObject)>[];
  final values = <int, TermInfo>{1: const TermInfo(id: 1), 2: _blocked};
  ConnectionPhase _current = ConnectionPhase.live;

  @override
  Map<int, TermInfo> get terms => Map.unmodifiable(values);

  @override
  ConnectionPhase get phase => _current;

  @override
  Session get session => fake;

  @override
  Layout get layout => Layout(
    spaces: [
      Space(
        id: 'space',
        name: 'Project',
        path: '/project',
        tabs: [
          LayoutTab(
            id: 'first',
            title: 'First tab',
            root: _split
                ? const SplitNode(
                    dir: SplitDir.row,
                    a: PaneNode(1),
                    b: PaneNode(2),
                  )
                : const PaneNode(1),
          ),
          if (!_split)
            const LayoutTab(
              id: 'second',
              title: 'Review tab',
              root: PaneNode(2),
            ),
        ],
      ),
    ],
  );

  void phaseTo(ConnectionPhase next) {
    _current = next;
    notifyListeners();
  }

  void update(TermInfo term) {
    values[term.id] = term;
    notifyListeners();
  }

  @override
  Future<void> refreshTerm(int id) async {}

  @override
  Future<JsonObject> call(String method, [JsonObject params = const {}]) async {
    calls.add((method, params));
    if (method.startsWith('term.size.')) update(const TermInfo(id: 1));
    return method == 'git.status'
        ? {'branch': 'main'}
        : {
            'ids': [1],
          };
  }
}

class _FakeSession implements Session {
  final attached = <int>[];

  @override
  Future<Terminal> attach({
    required int id,
    required int cols,
    required int rows,
    BigInt? resume,
  }) async {
    attached.add(id);
    return _FakeTerminal();
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeTerminal implements Terminal {
  final wire = StreamController<Uint8List>();
  @override
  Future<AttachInfo> info() async =>
      AttachInfo(replayBytes: BigInt.zero, liveStart: BigInt.zero, lost: false);

  @override
  Stream<Uint8List> output() => wire.stream;

  @override
  void resize({required int cols, required int rows}) {}

  @override
  Future<void> detach() => wire.close();

  @override
  void dispose() {}

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
