import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/mobile/machines_store.dart';
import 'package:krill_app/mobile/session_list.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:krill_app/src/rust/api/session.dart' show Session;
import 'package:material_ui/material_ui.dart';

import '../support/fake_session.dart';

const _servers = [
  MachineInfo(id: 'a', name: 'Alpha', kind: MachineKind.remote, addresses: []),
  MachineInfo(id: 'b', name: 'Bravo', kind: MachineKind.remote, addresses: []),
];

class _Machine extends MachineState {
  _Machine(this.rows, {this.online = true})
    : super(watch: () => throw StateError('test machine')) {
    _fake
      ..reply<void>(#sendBytes, (call) {
        calls.add((
          'send',
          {
            'id': call.namedArguments[#id],
            'bytes': call.namedArguments[#bytes],
          },
        ));
        return null;
      })
      ..reply<void>(#termSizeReclaim, (call) {
        calls.add(('term.size.reclaim', {'id': call.namedArguments[#id]}));
        return null;
      });
  }

  final _fake = FakeSession();

  final List<TermInfo> rows;
  final bool online;
  final calls = <(String, JsonObject)>[];

  @override
  ConnectionPhase get phase =>
      online ? ConnectionPhase.live : ConnectionPhase.reconnecting;

  @override
  Map<int, TermInfo> get terms => {for (final row in rows) row.id: row};

  @override
  Future<void> start() async {}

  void snapshot(List<TermInfo> terms) {
    rows
      ..clear()
      ..addAll(terms);
    notifyListeners();
  }

  @override
  Future<T> rpc<T>(Future<T> Function(Session session) body) =>
      online ? body(_fake) : super.rpc(body);
}

TermInfo _row(int id, String title, AgentStatus status, {TermSize? size}) =>
    TermInfo(
      id: id,
      label: title,
      status: status,
      agent: 'claude',
      size: size ?? const TermSize(),
    );

Future<Fleet> _mount(
  WidgetTester tester,
  _Machine a,
  _Machine b, {
  void Function(SessionRef)? open,
}) async {
  final store = MachinesStore(
    list: () async => _servers,
    add: (uri, device) async => throw StateError('unexpected pair'),
    forget: (id) async {},
  );
  await store.load();
  final fleet = Fleet(
    store: store,
    create: (machine) => machine.id == 'a' ? a : b,
  );
  await fleet.resume();
  await tester.pumpWidget(
    MaterialApp(
      localizationsDelegates: appLocalizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: SessionList(
        fleet: fleet,
        onOpen: open ?? (_) {},
        onMachines: () {},
        onSettings: () {},
      ),
    ),
  );
  await tester.pumpAndSettle();
  addTearDown(() {
    fleet.dispose();
    store.dispose();
  });
  return fleet;
}

void main() {
  testWidgets('live snapshots prune missing sessions and cap previews', (
    tester,
  ) async {
    final a = _Machine([_row(1, 'Alpha session', AgentStatus.working)]);
    final b = _Machine([_row(1, 'Bravo session', AgentStatus.working)]);
    final fleet = await _mount(tester, a, b);
    final [alpha, bravo] = fleet.sessions();
    for (final session in [alpha, bravo]) {
      fleet.togglePin(session);
      fleet.markRead(session);
      fleet.cachePreview(session, '${'🧑‍💻' * 120}truncated');
      expect(fleet.preview(session), '🧑‍💻' * 120);
    }

    a.snapshot([]);
    fleet.cachePreview(alpha, 'late preview');
    a.snapshot([alpha.term]);
    expect(fleet.pinned(alpha), isFalse);
    expect(fleet.unread(alpha), isTrue);
    expect(fleet.preview(alpha), isNull);
    expect(fleet.pinned(bravo), isTrue);
    expect(fleet.unread(bravo), isFalse);
    expect(fleet.preview(bravo), '🧑‍💻' * 120);
    await tester.pumpAndSettle();
  });

  testWidgets('groups_and_order_across_machines', (tester) async {
    await _mount(
      tester,
      _Machine([
        _row(1, 'Working here', AgentStatus.working),
        _row(2, 'Done here', AgentStatus.done),
      ]),
      _Machine([_row(1, 'Waiting there', AgentStatus.blocked)]),
    );
    expect(
      tester.getTopLeft(find.text('Waiting there')).dy,
      lessThan(tester.getTopLeft(find.text('Done here')).dy),
    );
    expect(
      tester.getTopLeft(find.text('Done here')).dy,
      lessThan(tester.getTopLeft(find.text('Working here')).dy),
    );
  });

  testWidgets('offline_machine_rows_disabled_others_live', (tester) async {
    final opened = <String>[];
    await _mount(
      tester,
      _Machine([_row(1, 'Live session', AgentStatus.blocked)]),
      _Machine([
        _row(1, 'Offline session', AgentStatus.blocked),
      ], online: false),
      open: (session) => opened.add(session.machineId),
    );
    expect(find.text('Bravo · Reconnecting…'), findsOneWidget);
    await tester.tap(find.text('Offline session'));
    await tester.tap(find.text('Live session'));
    expect(opened, ['a']);
  });

  testWidgets('Fleet.rpc rejects missing and offline machines', (tester) async {
    final fleet = await _mount(
      tester,
      _Machine([]),
      _Machine([], online: false),
    );
    var calls = 0;
    Future<int> body(Session session) async => ++calls;

    expect(fleet.machines.containsKey('b'), isTrue);
    for (final id in ['missing', 'b']) {
      await expectLater(
        fleet.rpc(id, body),
        throwsA(
          isA<RpcFailure>().having((error) => error.code, 'code', -32004),
        ),
      );
    }
    expect(calls, 0);
    expect(await fleet.rpc('a', body), 1);
  });

  testWidgets('connection_line_hidden_when_all_connected', (tester) async {
    await _mount(tester, _Machine([]), _Machine([]));
    expect(find.byKey(const ValueKey('connection-line')), findsNothing);
  });

  testWidgets('swipe_left_sends_escape_only_for_blocked_or_working', (
    tester,
  ) async {
    final machine = _Machine([
      _row(1, 'Active session', AgentStatus.working),
      _row(2, 'Finished session', AgentStatus.done),
    ]);
    await _mount(tester, machine, _Machine([]));
    await tester.drag(find.text('Finished session'), const Offset(-480, 0));
    await tester.pumpAndSettle();
    expect(machine.calls, isEmpty);
    await tester.drag(find.text('Active session'), const Offset(-480, 0));
    await tester.pumpAndSettle();
    expect(machine.calls.single.$1, 'send');
    expect(machine.calls.single.$2, {
      'id': 1,
      'bytes': [0x1b],
    });
  });

  testWidgets('phone_sized_row_shows_reclaim', (tester) async {
    final machine = _Machine([
      _row(
        1,
        'Small session',
        AgentStatus.blocked,
        size: const TermSize(mode: SizeMode.phoneSized),
      ),
    ]);
    await _mount(tester, machine, _Machine([]));
    expect(find.text('Desktop at phone size'), findsOneWidget);
    await tester.tap(find.text('Restore desktop size'));
    await tester.pumpAndSettle();
    expect(machine.calls.single.$1, 'term.size.reclaim');
  });

  testWidgets('blocked_row_tap_opens_m2', (tester) async {
    SessionRef? opened;
    await _mount(
      tester,
      _Machine([_row(1, 'Waiting', AgentStatus.blocked)]),
      _Machine([]),
      open: (session) => opened = session,
    );
    await tester.tap(find.text('Waiting'));
    expect(opened?.term.id, 1);
    expect(opened?.term.status, AgentStatus.blocked);
  });
}
