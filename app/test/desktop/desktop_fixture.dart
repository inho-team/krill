import 'dart:async';
import 'dart:typed_data';

import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/session.dart';
import 'package:krill_app/src/rust/api/terminal.dart';

const blockedFixtureTerm = TermInfo(
  id: 2,
  label: 'Needs Review',
  agent: 'codex',
  status: AgentStatus.blocked,
);

class FakeDesktopMachine extends MachineState {
  FakeDesktopMachine([this._split = false])
    : super(open: () => throw UnimplementedError());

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
  void write({required List<int> bytes}) => inputs.add(bytes);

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
