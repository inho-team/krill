import 'dart:async';

import 'package:krill_app/inbox/inbox_badge.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/git/views.dart';
import 'package:krill_app/src/rust/api/inbox/views.dart';
import 'package:krill_app/src/rust/api/session.dart';
import 'package:krill_app/src/rust/api/terminal.dart';
import 'package:krill_app/src/rust/api/watch/event.dart';
import 'package:krill_app/src/rust/api/wiki/views.dart';

import '../support/fake_inbox.dart';
import '../support/fake_session.dart';

const blockedFixtureTerm = TermInfo(
  id: 2,
  label: 'Needs Review',
  agent: 'codex',
  status: AgentStatus.blocked,
);

class FakeDesktopMachine extends MachineState {
  FakeDesktopMachine([this._split = false])
    : super(watch: () => throw UnimplementedError());

  final bool _split;
  final fake = _FakeSession();
  final calls = <(String, JsonObject)>[];
  final values = <int, TermInfo>{
    1: const TermInfo(id: 1),
    2: blockedFixtureTerm,
  };
  ConnectionPhase _current = ConnectionPhase.live;

  List<List<int>> get inputs => fake.inputs;

  @override
  Map<int, TermInfo> get terms => Map.unmodifiable(values);

  @override
  ConnectionPhase get phase => _current;

  @override
  Session get session => fake;

  @override
  Future<T> rpc<T>(Future<T> Function(Session session) body) =>
      phase == ConnectionPhase.live ? body(fake) : super.rpc(body);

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
  final inputs = <List<int>>[];

  final gitStatusPaths = <String>[];

  @override
  Future<GitStatusView> gitStatus({required String path}) async {
    gitStatusPaths.add(path);
    return GitStatusView(
      root: path,
      ahead: 0,
      behind: 0,
      entries: const [],
      truncated: false,
      conflicts: const [],
    );
  }

  @override
  Future<GitLogPageView> gitLog({
    required String path,
    required int limit,
    String? rev,
    int? skip,
  }) async => const GitLogPageView(commits: []);

  @override
  Future<GitPrView> gitPr({required String path}) async => const GitPrView();

  @override
  Future<Terminal> attach({
    required int id,
    required int cols,
    required int rows,
    BigInt? resume,
  }) async {
    attached.add(id);
    return _FakeTerminal(inputs);
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _FakeTerminal implements Terminal {
  _FakeTerminal(this.inputs);

  final List<List<int>> inputs;

  @override
  Future<void> write({required List<int> bytes}) async => inputs.add(bytes);

  final wire = StreamController<OutputBatch>();
  @override
  Future<AttachInfo> info() async =>
      AttachInfo(replayBytes: BigInt.zero, liveStart: BigInt.zero, lost: false);

  @override
  Stream<OutputBatch> output() => wire.stream;

  @override
  void consumeOutput({required int bytes}) {}

  @override
  void resize({required int cols, required int rows}) {}

  @override
  Future<void> detach() => wire.close();

  @override
  void dispose() {}

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class InboxDesktopMachine extends FakeDesktopMachine {
  InboxDesktopMachine({this.includeBatch = true, bool badge = false}) {
    inboxFake
      ..reply<InboxListView>(
        #inboxList,
        (_) => inboxList(includeBatch ? [item] : []),
      )
      ..reply<int>(#inboxOpenCount, (_) => includeBatch ? 1 : 0)
      ..reply<InboxItemView>(#inboxShow, (_) => item)
      ..reply<WikiListView>(
        #wikiList,
        (_) => const WikiListView(pages: [], pendingBatch: 19),
      )
      ..reply<WikiBatchView>(#wikiBatchShow, (_) => wikiBatch());
    if (badge) {
      inboxBadge = InboxBadge(rpc, const Stream.empty(), const Stream.empty());
    }
  }

  final bool includeBatch;
  final eventController = StreamController<WatchEvent>.broadcast();
  final inboxFake = FakeSession();
  static final item = inboxItem(
    7,
    kind: 'wiki_batch',
    title: 'Profile proposal',
    body: '',
    wikiBatch: 19,
  );

  @override
  InboxBadge? inboxBadge;

  @override
  Stream<WatchEvent> get events => eventController.stream;

  @override
  Layout get layout => Layout(
    spaces: [
      ...super.layout.spaces,
      const Space(
        id: 'another',
        name: 'Another space',
        path: '/another',
        tabs: [],
      ),
    ],
  );

  @override
  Future<T> rpc<T>(Future<T> Function(Session session) body) => body(inboxFake);

  @override
  void dispose() {
    inboxBadge?.dispose();
    unawaited(eventController.close());
    super.dispose();
  }
}
