import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/model/agents.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/session.dart';

void main() {
  testWidgets('mobile retries quickly after a drop and slows over time', (
    tester,
  ) async {
    final session = _Session();
    var opens = 0;
    final state = MachineState(
      adaptiveRetry: true,
      open: () async {
        if (++opens == 1) return session;
        throw Exception('offline');
      },
    );
    await state.start();
    session.publish({'type': 'snapshot', 'terms': []});
    await tester.pump();
    expect(state.phase, ConnectionPhase.live);
    unawaited(session.stream.close());
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    expect(opens, 2);
    await tester.pump(const Duration(seconds: 1));
    expect(opens, 2);
    await tester.pump(const Duration(seconds: 1));
    expect(opens, 3);
    for (final delay in [5, 15, 30, 60, 60]) {
      final previous = opens;
      await tester.pump(Duration(seconds: delay - 1));
      expect(opens, previous);
      await tester.pump(const Duration(seconds: 1));
      expect(opens, previous + 1);
    }
    state.dispose();
  });

  testWidgets('a recovered snapshot resets the next drop to the fast delay', (
    tester,
  ) async {
    final first = _Session();
    final recovered = _Session();
    var opens = 0;
    final state = MachineState(
      adaptiveRetry: true,
      open: () async => switch (++opens) {
        1 => first,
        3 => recovered,
        _ => throw Exception('offline'),
      },
    );
    await state.start();
    first.publish({'type': 'snapshot', 'terms': []});
    await tester.pump();
    unawaited(first.stream.close());
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 2));
    recovered.publish({'type': 'snapshot', 'terms': []});
    await tester.pump();
    expect(state.phase, ConnectionPhase.live);

    unawaited(recovered.stream.close());
    await tester.pump();
    await tester.pump(const Duration(seconds: 1));
    expect(opens, 4);
    state.dispose();
  });

  testWidgets(
    "malformed_initial_snapshot_reconnects_and_accepts_the_next_snapshot",
    (tester) async {
      final first = _Session();
      final second = _Session();
      var opens = 0;
      final state = MachineState(
        open: () async => opens++ == 0 ? first : second,
      );
      addTearDown(state.dispose);
      await state.start();

      first.publish({
        "type": "snapshot",
        "terms": [
          {"state": "running"},
        ],
      });
      await tester.pump();
      expect(state.phase, ConnectionPhase.reconnecting);

      await tester.pump(const Duration(seconds: 1));
      expect(opens, 2);
      second.publish({
        "type": "snapshot",
        "terms": [_term(9, "idle")],
      });
      await tester.pump();
      expect(state.phase, ConnectionPhase.live);
      expect(state.terms.keys, [9]);
    },
  );

  test('snapshot_then_status_updates_term', () async {
    final session = _Session();
    final state = MachineState(open: () async => session);
    addTearDown(state.dispose);
    await state.start();
    final live = _when(state, () => state.phase == ConnectionPhase.live);
    session.publish({
      'type': 'snapshot',
      'terms': [_term(1, 'idle'), _term(2, 'working')],
    });
    await live;
    final second = state.terms[2];

    session.terms = [
      _term(1, 'blocked')..['label'] = 'Updated',
      _term(2, 'done'),
    ];
    final updated = _when(state, () => state.terms[1]?.label == 'Updated');
    session.publish({'type': 'status', 'id': 1, 'status': 'blocked', 'seq': 2});
    await updated;
    expect(state.terms[1]?.status, AgentStatus.blocked);
    expect(state.terms[2], same(second));
    expect(session.calls, ['layout.get', 'bots.inbox_list', 'ls']);
  });

  test('event_processing_failure_keeps_the_session_live', () async {
    final session = _Session();
    final state = MachineState(open: () async => session);
    addTearDown(state.dispose);
    await state.start();
    final live = _when(state, () => state.phase == ConnectionPhase.live);
    session.publish({
      'type': 'snapshot',
      'terms': [_term(1, 'idle')],
    });
    await live;

    session.stream.add('{invalid JSON');
    session.failList = true;
    session.publish({'type': 'size', 'id': 1});
    await Future<void>.delayed(Duration.zero);
    expect(state.phase, ConnectionPhase.live);
    expect(state.terms[1]?.status, AgentStatus.idle);
    expect(session.calls, ['layout.get', 'bots.inbox_list', 'ls']);

    session.failList = false;
    session.terms = [_term(1, 'blocked')];
    session.publish({'type': 'status', 'id': 1, 'status': 'blocked', 'seq': 2});
    await _when(state, () => state.terms[1]?.status == AgentStatus.blocked);
    expect(state.session, same(session));
  });

  test('event_burst_coalesces_ls_and_keeps_latest_status', () async {
    final session = _Session();
    final state = MachineState(open: () async => session);
    addTearDown(state.dispose);
    await state.start();
    session.publish({
      'type': 'snapshot',
      'terms': [_term(1, 'idle')],
    });
    await _when(state, () => state.phase == ConnectionPhase.live);

    final stale = Completer<List<Map<String, dynamic>>>();
    session.listResponse = stale.future;
    session.publish({'type': 'size', 'id': 1});
    await Future<void>.delayed(Duration.zero);
    expect(session.calls.where((call) => call == 'ls'), hasLength(1));

    for (var i = 0; i < 100; i++) {
      session.publish({'type': 'size', 'id': 1});
    }
    session.publish({'type': 'status', 'id': 1, 'status': 'blocked', 'seq': 4});
    await Future<void>.delayed(Duration.zero);
    expect(state.terms[1]?.status, AgentStatus.blocked);
    expect(state.terms[1]?.statusSeq, 4);
    expect(session.calls.where((call) => call == 'ls'), hasLength(1));

    session.terms = [_term(1, 'working')..['status_seq'] = 3];
    session.listResponse = null;
    stale.complete([_term(1, 'done')..['status_seq'] = 4]);
    await Future<void>.delayed(Duration.zero);
    expect(session.calls.where((call) => call == 'ls'), hasLength(2));
    expect(state.terms[1]?.status, AgentStatus.blocked);
    expect(state.terms[1]?.statusSeq, 4);
  });

  test(
    "failed_ls_restores_the_dirty_batch_and_notifies_refresh_callers",
    () async {
      final session = _Session();
      final state = MachineState(open: () async => session);
      addTearDown(state.dispose);
      await state.start();
      session.publish({
        "type": "snapshot",
        "terms": [_term(1, "idle"), _term(2, "idle"), _term(3, "idle")],
      });
      await _when(state, () => state.phase == ConnectionPhase.live);

      final first = Completer<List<Map<String, dynamic>>>();
      session.listResponse = first.future;
      session.publish({"type": "size", "id": 1});
      await Future<void>.delayed(Duration.zero);
      expect(session.calls.where((method) => method == "ls"), hasLength(1));
      final failure = expectLater(
        state.refreshTerm(2),
        throwsA(isA<TimeoutException>()),
      );
      session.publish({"type": "size", "id": 3});
      await Future<void>.delayed(Duration.zero);

      session.listResponse = null;
      first.completeError(TimeoutException("ls"));
      await failure;
      expect(session.calls.where((method) => method == "ls"), hasLength(1));
      expect(state.phase, ConnectionPhase.live);

      session.terms = [
        for (final id in [1, 2, 3]) _term(id, "idle")..["label"] = "Updated",
      ];
      session.publish({"type": "size", "id": 3});
      await _when(state, () => state.terms[3]?.label == "Updated");
      expect(
        state.terms.values.map((term) => term.label),
        everyElement("Updated"),
      );
      expect(session.calls.where((method) => method == "ls"), hasLength(2));
    },
  );

  test('group_order_and_idle_excluded_shells', () {
    final terms = [
      TermInfo.fromJson(_term(1, 'working')),
      TermInfo.fromJson(_term(2, 'idle')),
      TermInfo.fromJson(_term(3, 'blocked')),
      TermInfo.fromJson(_term(4, 'done')),
      TermInfo.fromJson(_term(5, 'blocked')),
      const TermInfo(id: 6),
    ];
    final groups = groupAgents(terms, {5, 6});
    expect(groups.map((group) => group.kind), AgentGroupKind.values);
    expect(groups.expand((group) => group.terms).map((term) => term.id), [
      5,
      3,
      4,
      1,
      2,
    ]);
  });
}

Map<String, dynamic> _term(int id, String status) => {
  'id': id,
  'agent': 'codex',
  'status': status,
  'status_seq': 1,
  'state': 'running',
};

Future<void> _when(MachineState state, bool Function() condition) async {
  if (condition()) return;
  final done = Completer<void>();
  void listener() {
    if (!done.isCompleted && condition()) done.complete();
  }

  state.addListener(listener);
  try {
    await done.future.timeout(const Duration(seconds: 2));
  } finally {
    state.removeListener(listener);
  }
}

class _Session implements Session {
  final stream = StreamController<String>();
  final calls = <String>[];
  List<Map<String, dynamic>> terms = [];
  bool failList = false;
  Future<List<Map<String, dynamic>>>? listResponse;

  void publish(Map<String, dynamic> event) => stream.add(jsonEncode(event));

  @override
  Future<String> call({
    required String method,
    required String paramsJson,
  }) async {
    calls.add(method);
    if (method == 'ls' && failList) throw TimeoutException('ls');
    return jsonEncode(switch (method) {
      'layout.get' => {'rev': 0, 'spaces': []},
      'ls' => {'terms': await (listResponse ?? Future.value(terms))},
      _ => throw StateError(method),
    });
  }

  @override
  Future<Subscription> events() async => _Subscription(stream.stream);

  @override
  void dispose() => unawaited(stream.close());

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
