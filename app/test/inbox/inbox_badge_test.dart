import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/inbox/inbox_badge.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/mobile/machines_store.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:krill_app/src/rust/api/session.dart';

import '../support/fake_rpc.dart';

void main() {
  late FakeRpc rpc;
  late StreamController<void> reconnected;

  setUp(() {
    rpc = FakeRpc();
    reconnected = StreamController.broadcast();
  });

  tearDown(() async {
    await rpc.events.close();
    await reconnected.close();
  });

  InboxBadge startBadge() {
    final badge = InboxBadge(rpc.call, rpc.events.stream, reconnected.stream);
    addTearDown(badge.dispose);
    return badge;
  }

  testWidgets('counts_open_items_on_start', (tester) async {
    rpc.reply('bots.inbox_list', (_) => _inbox(2));
    final badge = startBadge();
    await tester.pump();

    expect(rpc.calls.single.$1, 'bots.inbox_list');
    expect(rpc.calls.single.$2, {'include_done': false});
    expect(badge.open, 2);
  });

  testWidgets('debounces_burst_of_inbox_events', (tester) async {
    rpc.reply('bots.inbox_list', (_) => _inbox(1));
    final badge = startBadge();
    await tester.pump();
    rpc.calls.clear();
    rpc.reply('bots.inbox_list', (_) => _inbox(3));

    for (var i = 0; i < 5; i++) {
      rpc.events.add({'type': 'inbox'});
      await tester.pump();
      if (i < 4) await tester.pump(const Duration(milliseconds: 100));
    }
    await tester.pump(const Duration(milliseconds: 499));
    expect(rpc.calls, isEmpty);
    expect(badge.open, 1);

    rpc.events.add({'type': 'layout'});
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 1));
    expect(rpc.calls, hasLength(1));
    expect(badge.open, 3);
    await tester.pump(const Duration(milliseconds: 500));
    expect(rpc.calls, hasLength(1));
  });

  testWidgets('keeps_no_item_list', (tester) async {
    final items = <JsonObject>[
      {'id': 1},
    ];
    rpc.reply('bots.inbox_list', (_) => {'items': items});
    final badge = startBadge();
    await tester.pump();

    items.clear();
    expect(badge.open, 1);
    expect(() => (badge as dynamic).items, throwsNoSuchMethodError);
  });

  testWidgets('failure_counts_zero', (tester) async {
    rpc.reply('bots.inbox_list', (_) => _inbox(1));
    final badge = startBadge();
    await tester.pump();
    expect(badge.open, 1);

    rpc.reply('bots.inbox_list', (_) => const RpcFailure(-32601, 'not found'));
    reconnected.add(null);
    await tester.pump();
    expect(badge.open, 0);
  });

  testWidgets('recounts_on_reconnect', (tester) async {
    rpc.reply('bots.inbox_list', (_) => _inbox(1));
    final badge = startBadge();
    await tester.pump();
    rpc.reply('bots.inbox_list', (_) => _inbox(4));

    rpc.events.add({'type': 'inbox'});
    await tester.pump();
    reconnected.add(null);
    await tester.pump();
    expect(badge.open, 4);
    expect(rpc.calls, hasLength(2));
    await tester.pump(const Duration(milliseconds: 500));
    expect(rpc.calls, hasLength(2));
  });

  testWidgets('fleet_sums_machines', (tester) async {
    final first = _Session(2);
    final second = _Session(3);
    final replacement = _Session(1);
    var openings = 0;
    final store = MachinesStore(
      list: () async => const [
        MachineInfo(
          id: 'a',
          name: 'A',
          kind: MachineKind.remote,
          addresses: [],
        ),
        MachineInfo(
          id: 'b',
          name: 'B',
          kind: MachineKind.remote,
          addresses: [],
        ),
      ],
      add: (_, _) async => throw StateError('unexpected pair'),
      forget: (_) async {},
    );
    final fleet = Fleet(
      store: store,
      create: (machine) => MachineState(
        open: () async => machine.id == 'b'
            ? second
            : openings++ == 0
            ? first
            : replacement,
      ),
    );
    addTearDown(() {
      fleet.dispose();
      store.dispose();
    });

    final reportedCounts = <int>[];
    fleet.addListener(() => reportedCounts.add(fleet.openInboxCount));
    await store.load();
    await fleet.resume();
    final machine = fleet.machines['a']!;
    expect(machine.inboxBadge, isNull);

    first.publish('snapshot');
    second.publish('snapshot');
    await tester.pump();
    expect(fleet.openInboxCount, 5);
    expect(reportedCounts.last, 5);

    first.open = 4;
    first.publish('inbox');
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(reportedCounts.last, 7);

    first.publish('inbox');
    await tester.pump();
    unawaited(first.eventsController.close());
    await tester.pump();
    expect(machine.inboxBadge, isNull);
    expect(reportedCounts.last, 3);
    await tester.pump(const Duration(milliseconds: 500));
    expect(first.inboxCalls, 2);

    await tester.pump(const Duration(milliseconds: 500));
    replacement.publish('snapshot');
    await tester.pump();
    expect(replacement.inboxCalls, 1);
    expect(reportedCounts.last, 4);

    fleet.pause();
    expect(machine.inboxBadge, isNull);
    expect(reportedCounts.last, 0);
  });
}

JsonObject _inbox(int count) => {
  'items': List.generate(count, (id) => {'id': id}),
};

class _Session implements Session {
  _Session(this.open);

  final eventsController = StreamController<String>();
  int open;
  int inboxCalls = 0;

  void publish(String type) =>
      eventsController.add(jsonEncode({'type': type, 'terms': []}));

  @override
  Future<String> call({
    required String method,
    required String paramsJson,
  }) async {
    switch (method) {
      case 'bots.inbox_list':
        inboxCalls++;
        return jsonEncode(_inbox(open));
      case 'layout.get':
        return '{"rev":0,"spaces":[]}';
      default:
        throw StateError(method);
    }
  }

  @override
  Future<Subscription> events() async => _Subscription(eventsController.stream);

  @override
  void dispose() => unawaited(eventsController.close());

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Subscription implements Subscription {
  _Subscription(Stream<String> stream) : _lines = StreamIterator(stream);

  final StreamIterator<String> _lines;

  @override
  Future<String> next() async {
    if (await _lines.moveNext()) return _lines.current;
    throw StateError('closed');
  }

  @override
  Future<void> close() => _lines.cancel();

  @override
  void dispose() {}

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
