import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/model/agents.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/session.dart';

void main() {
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

    session.terms = [_term(1, 'blocked'), _term(2, 'done')];
    final updated = _when(
      state,
      () => state.terms[1]?.status == AgentStatus.blocked,
    );
    session.publish({'type': 'status', 'id': 1, 'status': 'blocked', 'seq': 2});
    await updated;
    expect(state.terms[2], same(second));
    expect(session.calls, ['layout.get', 'ls']);
  });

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

  void publish(Map<String, dynamic> event) => stream.add(jsonEncode(event));

  @override
  Future<String> call({
    required String method,
    required String paramsJson,
  }) async {
    calls.add(method);
    return jsonEncode(switch (method) {
      'layout.get' => {'rev': 0, 'spaces': []},
      'ls' => {'terms': terms},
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
