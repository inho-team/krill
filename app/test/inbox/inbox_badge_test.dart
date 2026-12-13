import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/inbox/inbox_badge.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/mobile/machines_store.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/inbox/views.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:krill_app/src/rust/api/watch.dart';
import 'package:krill_app/src/rust/api/watch/event.dart';

import '../support/fake_machine_watch.dart';
import '../support/fake_inbox.dart';
import '../support/fake_session.dart';

void main() {
  late FakeInbox inbox;
  late StreamController<void> reconnected;

  setUp(() {
    inbox = FakeInbox();
    reconnected = StreamController.broadcast();
  });

  tearDown(() async {
    await inbox.dispose();
    await reconnected.close();
  });

  InboxBadge startBadge() {
    final badge = InboxBadge(
      inbox.rpc,
      inbox.events.stream,
      reconnected.stream,
    );
    addTearDown(badge.dispose);
    return badge;
  }

  testWidgets('counts_open_items_on_start', (tester) async {
    inbox.session.reply<InboxListView>(#inboxList, (_) => _inbox(2));
    final badge = startBadge();
    await tester.pump();

    expect(inbox.calls(#inboxList), [
      {#includeDone: false},
    ]);
    expect(badge.open, 2);
  });

  testWidgets('debounces_burst_of_inbox_events', (tester) async {
    inbox.session.reply<InboxListView>(#inboxList, (_) => _inbox(1));
    final badge = startBadge();
    await tester.pump();
    inbox.session.calls.clear();
    inbox.session.reply<InboxListView>(#inboxList, (_) => _inbox(3));

    for (var i = 0; i < 5; i++) {
      inbox.events.add(const WatchEvent.inbox());
      await tester.pump();
      if (i < 4) await tester.pump(const Duration(milliseconds: 100));
    }
    await tester.pump(const Duration(milliseconds: 499));
    expect(inbox.calls(#inboxList), isEmpty);
    expect(badge.open, 1);

    // Another event kind must not restart the debounce.
    inbox.events.add(const WatchEvent.wiki(batch: 1));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 1));
    expect(inbox.calls(#inboxList), hasLength(1));
    expect(badge.open, 3);
    await tester.pump(const Duration(milliseconds: 500));
    expect(inbox.calls(#inboxList), hasLength(1));
  });

  testWidgets('keeps_no_item_list', (tester) async {
    final items = <InboxItemView>[inboxItem(1)];
    inbox.session.reply<InboxListView>(#inboxList, (_) => inboxList(items));
    final badge = startBadge();
    await tester.pump();

    items.clear();
    expect(badge.open, 1);
    expect(() => (badge as dynamic).items, throwsNoSuchMethodError);
  });

  testWidgets('failure_counts_zero', (tester) async {
    inbox.session.reply<InboxListView>(#inboxList, (_) => _inbox(1));
    final badge = startBadge();
    await tester.pump();
    expect(badge.open, 1);

    inbox.session.reply<InboxListView>(
      #inboxList,
      (_) => const RpcFailure(-32601, 'not found'),
    );
    reconnected.add(null);
    await tester.pump();
    expect(badge.open, 0);
  });

  testWidgets('recounts_on_reconnect', (tester) async {
    inbox.session.reply<InboxListView>(#inboxList, (_) => _inbox(1));
    final badge = startBadge();
    await tester.pump();
    inbox.session.reply<InboxListView>(#inboxList, (_) => _inbox(4));

    inbox.events.add(const WatchEvent.inbox());
    await tester.pump();
    reconnected.add(null);
    await tester.pump();
    expect(badge.open, 4);
    expect(inbox.calls(#inboxList), hasLength(2));
    await tester.pump(const Duration(milliseconds: 500));
    expect(inbox.calls(#inboxList), hasLength(2));
  });

  testWidgets('fleet_sums_machines', (tester) async {
    final first = _Session(2);
    final second = _Session(3);
    final replacement = _Session(1);
    final watches = {
      'a': FakeMachineWatch()..liveSession = first,
      'b': FakeMachineWatch()..liveSession = second,
    };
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
      create: (machine) => MachineState(watch: () => watches[machine.id]!),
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

    watches['a']!.emit(_snapshot(WatchPhase.live, 1));
    watches['b']!.emit(_snapshot(WatchPhase.live, 1));
    await tester.pump();
    expect(fleet.openInboxCount, 5);
    expect(reportedCounts.last, 5);

    first.open = 4;
    watches['a']!.emit(_inboxEvent);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 500));
    expect(reportedCounts.last, 7);

    watches['a']!.emit(_inboxEvent);
    await tester.pump();
    watches['a']!.emit(_snapshot(WatchPhase.reconnecting, 1));
    await tester.pump();
    expect(machine.inboxBadge, isNull);
    expect(reportedCounts.last, 3);
    await tester.pump(const Duration(milliseconds: 500));
    expect(first.inboxCalls, 2);

    await tester.pump(const Duration(milliseconds: 500));
    watches['a']!
      ..liveSession = replacement
      ..emit(const WatchUpdate.reconnected())
      ..emit(_snapshot(WatchPhase.live, 2));
    await tester.pump();
    expect(replacement.inboxCalls, 1);
    expect(reportedCounts.last, 4);

    fleet.pause();
    expect(machine.inboxBadge, isNull);
    expect(reportedCounts.last, 0);
  });
}

InboxListView _inbox(int count) =>
    inboxList([for (var id = 0; id < count; id++) inboxItem(id)]);

const _inboxEvent = WatchUpdate.event(
  raw: '{"type":"inbox"}',
  typed: WatchEvent.inbox(),
);

WatchUpdate _snapshot(WatchPhase phase, int generation) => WatchUpdate.state(
  WatchSnapshot(
    generation: BigInt.from(generation),
    phase: phase,
    waitingToRetry: false,
    terms: const [],
  ),
);

class _Session extends FakeSession {
  _Session(this.open) {
    reply<InboxListView>(#inboxList, (_) {
      inboxCalls++;
      return _inbox(open);
    });
  }

  int open;
  int inboxCalls = 0;
}
