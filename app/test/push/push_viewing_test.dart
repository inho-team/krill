import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/mobile/chat_screen.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/mobile/machines_store.dart';
import 'package:krill_app/mobile/mobile_home.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/push/viewing.dart';
import 'package:krill_app/src/rust/api/chat/channel.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:krill_app/src/rust/api/push.dart';
import 'package:krill_app/src/rust/api/session.dart';
import 'package:material_ui/material_ui.dart';

const _server = MachineInfo(
  id: 'host',
  name: 'Server',
  kind: MachineKind.remote,
  addresses: [],
);
const _view = (machine: 'host', kind: 'terminal', id: 5);
const _visible = PushScreenView.terminal(id: 5);
const PushScreenView? _hidden = null;

class _Session implements Session {
  _Session(this.reports);

  final List<PushScreenView?> reports;

  @override
  Future<void> pushView({PushScreenView? screen}) async => reports.add(screen);

  @override
  Future<ChatChannel> chatSubscribe({required int id, int? cursor}) async =>
      throw Exception('No transcript in this fixture');

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Machine extends MachineState {
  _Machine() : super(watch: () => throw StateError('fixture'));

  final reports = <PushScreenView?>[];
  late Session _connection = _Session(reports);

  @override
  Session get session => _connection;

  @override
  ConnectionPhase get phase => ConnectionPhase.live;

  @override
  Map<int, TermInfo> get terms => {
    5: const TermInfo(
      id: 5,
      label: 'My session',
      agent: 'claude',
      status: AgentStatus.working,
    ),
  };

  @override
  Future<void> start() async {}

  @override
  Future<T> rpc<T>(Future<T> Function(Session session) body) =>
      body(_connection);

  void reconnectWithFreshSession() {
    _connection = _Session(reports);
    notifyListeners();
  }
}

void main() {
  testWidgets(
    'reports only the foreground route and restores it on reconnect',
    (tester) async {
      final machine = _Machine();
      final store = MachinesStore(
        list: () async => [_server],
        add: (_, _) async => throw StateError('fixture'),
        forget: (_) async {},
      );
      await store.load();
      final viewing = PushViewingObserver();
      addTearDown(store.dispose);

      await tester.pumpWidget(
        KrillApp(
          viewing: viewing,
          home: MobileSessions(
            store: store,
            deviceName: 'Fixture',
            push: null,
            viewing: viewing,
            createFleet: () => Fleet(store: store, create: (_) => machine),
          ),
        ),
      );
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(machine.reports, isEmpty);

      await tester.tap(find.text('My session'));
      await tester.pumpAndSettle();
      final chat = tester.element(find.byType(ChatScreen));
      expect(machine.reports, [_visible]);

      unawaited(
        Navigator.of(chat)
            .push<void>(MaterialPageRoute(builder: (_) => const Scaffold())),
      );
      await tester.pumpAndSettle();
      expect(machine.reports, [_visible, _hidden]);
      viewing.navigator!.pop();
      await tester.pumpAndSettle();
      expect(machine.reports.last, _visible);

      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
      await tester.pumpAndSettle();
      expect(machine.reports.last, _hidden);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(machine.reports.last, _visible);

      final before = machine.reports.length;
      machine.reconnectWithFreshSession();
      await tester.pumpAndSettle();
      expect(machine.reports.skip(before), [_visible]);
      viewing.navigator!.pop();
      await tester.pumpAndSettle();
      expect(machine.reports.last, _hidden);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );

  test('coalesces route changes while a report is in flight', () async {
    final first = Completer<void>();
    final calls = <PushScreenView?>[];
    final reporter = PushViewReporter((screen) async {
      calls.add(screen);
      if (calls.length == 1) await first.future;
    });
    reporter.update(_view);
    reporter.update((machine: 'host', kind: 'terminal', id: 6));
    reporter.update(null);
    expect(calls, [_visible]);
    first.complete();
    await Future<void>.delayed(Duration.zero);
    expect(calls, [_visible, _hidden]);
  });
}
