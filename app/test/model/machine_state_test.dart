import 'dart:convert';

import 'package:flutter_rust_bridge/flutter_rust_bridge.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/model/agents.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/inbox/views.dart';
import 'package:krill_app/src/rust/api/session.dart';
import 'package:krill_app/src/rust/api/watch.dart';
import 'package:krill_app/src/rust/api/watch/event.dart';

import '../support/fake_machine_watch.dart';
import '../support/fake_session.dart';
import '../support/term_info_json.dart';

void main() {
  late FakeMachineWatch watch;
  late MachineState state;
  var disposed = false;

  setUp(() async {
    disposed = false;
    watch = FakeMachineWatch()..liveSession = _Session();
    state = MachineState(watch: () => watch);
    addTearDown(() {
      if (!disposed) state.dispose();
    });
    await state.start();
  });

  Future<void> emit(WatchUpdate update) async {
    watch.emit(update);
    await Future<void>.delayed(Duration.zero);
  }

  test('state_update_fills_terms_layout_and_phase', () async {
    await emit(
      _state(WatchPhase.live, terms: [_term(1), _term(2)], layoutRev: 3),
    );

    expect(watch.started, isTrue);
    expect(state.phase, ConnectionPhase.live);
    expect(state.terms.keys, [1, 2]);
    expect(state.layout.rev, 3);
    expect(state.lastError, isNull);
  });

  test('unchanged_terms_keep_identity', () async {
    await emit(_state(WatchPhase.live, terms: [_term(1), _term(2)]));
    final first = state.terms[1];
    final second = state.terms[2];

    await emit(
      _state(
        WatchPhase.live,
        terms: [
          _term(1, status: 'blocked', seq: 2),
          _term(2),
        ],
      ),
    );

    expect(state.terms[2], same(second));
    expect(state.terms[1], isNot(same(first)));
    expect(state.terms[1]?.status, AgentStatus.blocked);
    expect(state.terms[1]?.statusSeq, 2);
  });

  test('prompt_lists_are_compared_by_value', () async {
    await emit(_state(WatchPhase.live, terms: [_term(1, prompt: _prompt())]));
    final first = state.terms[1];

    await emit(_state(WatchPhase.live, terms: [_term(1, prompt: _prompt())]));
    expect(state.terms[1], same(first));

    await emit(
      _state(
        WatchPhase.live,
        terms: [_term(1, prompt: _prompt(label: 'No'))],
      ),
    );
    expect(state.terms[1], isNot(same(first)));
    expect(state.terms[1]?.prompt?.options.last.label, 'No');
  });

  test('session_is_fetched_once_per_generation', () async {
    final first = watch.liveSession! as _Session;
    await emit(_state(WatchPhase.live, generation: 1));
    await emit(_state(WatchPhase.live, generation: 1));

    expect(watch.sessionCalls, 1);
    expect(state.session, same(first));

    final second = _Session();
    watch.liveSession = second;
    await emit(_state(WatchPhase.live, generation: 2));

    expect(watch.sessionCalls, 2);
    expect(state.session, same(second));
    expect(first.disposed, isTrue);
  });

  test('rpc_throws_unavailable_when_not_live', () async {
    await emit(_state(WatchPhase.connecting, generation: 1));
    var ran = false;

    await expectLater(
      state.rpc((session) async {
        ran = true;
        return 1;
      }),
      throwsA(isA<RpcFailure>().having((e) => e.code, 'code', -32004)),
    );
    expect(ran, isFalse);
  });

  test('rpc_maps_anyhow_rpc_errors', () async {
    final fake = FakeSession()
      ..reply<void>(
        #pushUnregister,
        (_) => AnyhowException('rpc:-32010:stale'),
      );
    watch.liveSession = fake;
    await emit(_state(WatchPhase.live, generation: 1));

    await expectLater(
      state.rpc((session) => session.pushUnregister()),
      throwsA(
        isA<RpcFailure>()
            .having((e) => e.code, 'code', -32010)
            .having((e) => e.message, 'message', 'stale'),
      ),
    );

    fake.reply<void>(#pushUnregister, (_) => AnyhowException('range:id:9'));
    await expectLater(
      state.rpc((session) => session.pushUnregister()),
      throwsA(isA<AnyhowException>()),
    );
  });

  test('session_is_not_fetched_before_live', () async {
    await emit(_state(WatchPhase.connecting, generation: 1));

    expect(watch.sessionCalls, 0);
    expect(state.session, isNull);
    await expectLater(
      state.call('ls'),
      throwsA(isA<RpcFailure>().having((e) => e.code, 'code', -32004)),
    );
  });

  test('raw_events_and_reconnected_are_forwarded', () async {
    final events = <JsonObject>[];
    var reconnects = 0;
    state.rawEvents.listen(events.add);
    state.reconnected.listen((_) => reconnects++);

    await emit(
      const WatchUpdate.event(
        raw: '{"type":"inbox","id":1}',
        typed: WatchEvent.inbox(id: 1),
      ),
    );
    await emit(const WatchUpdate.reconnected());
    expect(reconnects, 0);
    await emit(_state(WatchPhase.reconnecting, generation: 1));
    expect(reconnects, 0);
    await emit(_state(WatchPhase.live, generation: 2));

    expect(events, [
      {'type': 'inbox', 'id': 1},
    ]);
    expect(reconnects, 1);
    await emit(_state(WatchPhase.live, generation: 2));
    expect(reconnects, 1);
  });

  test('reconnected_fires_after_live_state_is_applied', () async {
    await emit(_state(WatchPhase.live, generation: 1));
    await emit(_state(WatchPhase.reconnecting, generation: 1, error: 'lost'));
    expect(state.inboxBadge, isNull);
    final next = _Session();
    watch.liveSession = next;

    ConnectionPhase? phase;
    Session? session;
    Object? result;
    state.reconnected.listen((_) async {
      phase = state.phase;
      session = state.session;
      try {
        result = await state.rpc(
          (session) => session.inboxList(includeDone: false),
        );
      } catch (error) {
        result = error;
      }
    });

    await emit(const WatchUpdate.reconnected());
    expect(phase, isNull);
    await emit(_state(WatchPhase.live, generation: 2));
    await Future<void>.delayed(Duration.zero);

    expect(phase, ConnectionPhase.live);
    expect(session, same(next));
    expect((result as InboxListView).items, isEmpty);
    expect(state.inboxBadge, isNotNull);
    // One count from the listener and one from the new badge itself; a badge
    // attached before the broadcast would have counted a second time.
    expect(next.calls, 2);
  });

  test('malformed_event_only_sets_last_error', () async {
    final events = <JsonObject>[];
    state.rawEvents.listen(events.add);
    await emit(_state(WatchPhase.live, terms: [_term(1)]));

    await emit(const WatchUpdate.event(raw: '{invalid JSON'));

    expect(events, isEmpty);
    expect(state.lastError, isA<FormatException>());
    expect(state.phase, ConnectionPhase.live);
  });

  test(
    'raw, typed and document streams deliver each matching event once',
    () async {
      final raw = <JsonObject>[];
      final typed = <WatchEvent>[];
      final docs = <DocEvent>[];
      state.rawEvents.listen(raw.add);
      state.events.listen(typed.add);
      state.docEvents.listen(docs.add);

      const git = WatchEvent.gitChanged(root: '/r');
      await emit(
        const WatchUpdate.event(
          raw: '{"type":"git_changed","root":"/r"}',
          typed: git,
        ),
      );
      const doc = WatchEvent.doc(
        path: '/r/file',
        kind: DocEventKindView.saved,
        version: 4,
        dirty: false,
        diskHash: 'saved-hash',
      );
      const docJson = {
        'type': 'doc',
        'path': '/r/file',
        'kind': 'saved',
        'version': 4,
        'dirty': false,
        'disk_hash': 'saved-hash',
      };
      await emit(WatchUpdate.event(raw: jsonEncode(docJson), typed: doc));

      expect(raw, [
        {'type': 'git_changed', 'root': '/r'},
        docJson,
      ]);
      expect(typed, [git, doc]);
      final saved = docs.single;
      expect(
        (saved.path, saved.kind, saved.version, saved.dirty, saved.diskHash),
        ('/r/file', DocEventKind.saved, 4, false, 'saved-hash'),
      );
    },
  );

  test('raw_events_not_decoded_without_listener', () async {
    final typed = <WatchEvent>[];
    state.events.listen(typed.add);
    await emit(_state(WatchPhase.live, terms: [_term(1)]));

    await emit(
      const WatchUpdate.event(
        raw: '{invalid JSON',
        typed: WatchEvent.inbox(id: 2),
      ),
    );

    expect(state.lastError, isNull);
    expect(typed, [const WatchEvent.inbox(id: 2)]);
  });

  test('inbox_badge_follows_live_phase', () async {
    await emit(_state(WatchPhase.live));
    expect(state.inboxBadge, isNotNull);

    await emit(_state(WatchPhase.reconnecting, error: 'lost'));
    expect(state.inboxBadge, isNull);
    expect(state.lastError, 'lost');
  });

  test('refresh_term_when_offline_throws_unavailable', () async {
    await emit(_state(WatchPhase.connecting));

    expect(
      () => state.refreshTerm(1),
      throwsA(isA<RpcFailure>().having((e) => e.code, 'code', -32004)),
    );
    expect(watch.refreshed, isEmpty);
  });

  test('refresh_term_forwards_and_parses_rpc_failures', () async {
    await emit(_state(WatchPhase.live, terms: [_term(1)]));
    await state.refreshTerm(1);
    expect(watch.refreshed, [1]);

    watch.refreshError = AnyhowException('rpc:-32001:no such term');
    await expectLater(
      state.refreshTerm(7),
      throwsA(isA<RpcFailure>().having((e) => e.code, 'code', -32001)),
    );
  });

  test('accept_layout_applies_newer_revisions_and_forwards_them', () async {
    await emit(_state(WatchPhase.live, layoutRev: 3));

    state.acceptLayout(const Layout(rev: 2));
    expect(state.layout.rev, 3);
    expect(watch.acceptedLayouts, isEmpty);

    state.acceptLayout(const Layout(rev: 4));
    expect(state.layout.rev, 4);
    expect(watch.acceptedLayouts, [jsonEncode(const Layout(rev: 4).toJson())]);

    await emit(_state(WatchPhase.live, layoutRev: 3));
    expect(state.layout.rev, 4);
  });

  test('reconnect_is_forwarded', () async {
    state.reconnect();
    expect(watch.reconnects, 1);
  });

  test('dispose_closes_the_watch', () async {
    final session = watch.liveSession! as _Session;
    await emit(_state(WatchPhase.live));
    var notified = 0;
    state.addListener(() => notified++);

    state.dispose();
    disposed = true;
    expect(watch.closed, isTrue);
    expect(watch.disposed, isTrue);
    expect(session.disposed, isTrue);
    expect(state.inboxBadge, isNull);

    // Rust may still deliver updates while it closes in the background.
    await emit(_state(WatchPhase.reconnecting));
    await emit(const WatchUpdate.reconnected());
    expect(notified, 0);
  });

  test('term_from_watch_matches_term_from_json', () {
    final fromWatch = TermInfo.fromWatch(
      _term(
        4,
        status: 'blocked',
        seq: 9,
        state: 'mystery',
        sizeMode: 'phone_sized',
        restoreAtMs: 1000,
        changedAtMs: 2000,
        prompt: _prompt(),
      ),
    );
    final fromJson = termInfoFromJson({
      'id': 4,
      'agent': 'codex',
      'label': 'Label',
      'cwd': '/w',
      'state': 'mystery',
      'status': 'blocked',
      'status_seq': 9,
      'cols': 120,
      'rows': 40,
      'size': {'mode': 'phone_sized', 'restore_at_ms': 1000},
      'exit_code': 3,
      'exit_signal': 9,
      'prompt': {
        'kind': 'permission',
        'title': 'Run?',
        'body': ['git status'],
        'options': [
          {'index': 1, 'label': 'Yes'},
          {'index': 2, 'label': 'Maybe'},
        ],
        'fingerprint': 'fp',
      },
    });

    for (final term in [fromWatch, fromJson]) {
      expect(term.state, TermState.unreachable);
      expect(term.status, AgentStatus.blocked);
      expect(term.size.mode, SizeMode.phoneSized);
    }
    expect(
      [
        fromWatch.id,
        fromWatch.label,
        fromWatch.agent,
        fromWatch.cwd,
        fromWatch.statusSeq,
        fromWatch.cols,
        fromWatch.rows,
        fromWatch.size.restoreAt,
        fromWatch.exitCode,
        fromWatch.exitSignal,
        fromWatch.prompt?.kind,
        fromWatch.prompt?.title,
        fromWatch.prompt?.body,
        fromWatch.prompt?.options.map((o) => (o.index, o.label)).toList(),
        fromWatch.prompt?.fingerprint,
      ],
      [
        fromJson.id,
        fromJson.label,
        fromJson.agent,
        fromJson.cwd,
        fromJson.statusSeq,
        fromJson.cols,
        fromJson.rows,
        fromJson.size.restoreAt,
        fromJson.exitCode,
        fromJson.exitSignal,
        fromJson.prompt?.kind,
        fromJson.prompt?.title,
        fromJson.prompt?.body,
        fromJson.prompt?.options.map((o) => (o.index, o.label)).toList(),
        fromJson.prompt?.fingerprint,
      ],
    );
    expect(fromWatch.statusChangedAt?.millisecondsSinceEpoch, 2000);
    expect(TermInfo.fromWatch(_term(5)).statusChangedAt, isNull);
  });

  test('group_order_and_idle_excluded_shells', () {
    final terms = [
      termInfoFromJson(_jsonTerm(1, 'working')),
      termInfoFromJson(_jsonTerm(2, 'idle')),
      termInfoFromJson(_jsonTerm(3, 'blocked')),
      termInfoFromJson(_jsonTerm(4, 'done')),
      termInfoFromJson(_jsonTerm(5, 'blocked')),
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

WatchUpdate _state(
  WatchPhase phase, {
  int generation = 1,
  List<WatchTerm> terms = const [],
  int? layoutRev,
  String? error,
}) => WatchUpdate.state(
  WatchSnapshot(
    generation: BigInt.from(generation),
    phase: phase,
    waitingToRetry: false,
    terms: terms,
    layoutJson: layoutRev == null ? null : '{"rev":$layoutRev,"spaces":[]}',
    lastError: error,
  ),
);

WatchTerm _term(
  int id, {
  String status = 'idle',
  int seq = 1,
  String state = 'running',
  String sizeMode = 'desktop',
  int? restoreAtMs,
  int? changedAtMs,
  WatchPrompt? prompt,
}) => WatchTerm(
  id: id,
  label: 'Label',
  agent: 'codex',
  cwd: '/w',
  state: state,
  status: status,
  statusSeq: BigInt.from(seq),
  cols: 120,
  rows: 40,
  sizeMode: sizeMode,
  restoreAtMs: restoreAtMs,
  exitCode: 3,
  exitSignal: 9,
  prompt: prompt,
  statusChangedAtMs: changedAtMs,
);

// Fresh lists each call so equality cannot rely on identity.
WatchPrompt _prompt({String label = 'Maybe'}) => WatchPrompt(
  kind: 'permission',
  title: 'Run?',
  body: ['git status'],
  options: [
    const WatchPromptOption(index: 1, label: 'Yes'),
    WatchPromptOption(index: 2, label: label),
  ],
  fingerprint: 'fp',
);

Map<String, dynamic> _jsonTerm(int id, String status) => {
  'id': id,
  'agent': 'codex',
  'status': status,
  'status_seq': 1,
  'state': 'running',
};

class _Session implements Session {
  bool disposed = false;
  int calls = 0;

  @override
  Future<InboxListView> inboxList({required bool includeDone}) async {
    calls++;
    return const InboxListView(items: []);
  }

  @override
  Future<int> inboxOpenCount() async {
    calls++;
    return 0;
  }

  @override
  void dispose() => disposed = true;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
