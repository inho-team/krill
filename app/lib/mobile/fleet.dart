import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart' show StringCharacters;

import '../model/agents.dart';
import '../model/machine_state.dart';
import '../model/protocol.dart';
import '../src/rust/api/machines.dart';
import '../src/rust/api/watch.dart';
import 'machines_store.dart';

typedef SessionKey = (String machineId, int terminalId);

class SessionRef {
  const SessionRef({required this.machineId, required this.term, this.space});

  final String machineId;
  final TermInfo term;
  final String? space;

  SessionKey get key => (machineId, term.id);
  String get title => term.label ?? term.agent ?? '#${term.id}';
}

class Fleet extends ChangeNotifier {
  Fleet({
    required this.store,
    MachineState Function(MachineInfo)? create,
    this._networkChanges,
  }) : _create =
           create ??
           ((machine) => MachineState(
             watch: () => watchMobileMachine(
               appDir: store.appDir!,
               machineId: machine.id,
             ),
           )) {
    store.addListener(_changedStore);
  }

  static const _networkEvents = EventChannel('dev.krill.app/network');

  final MachinesStore store;
  final MachineState Function(MachineInfo) _create;
  final Stream<void>? _networkChanges;
  StreamSubscription<void>? _network;
  final Map<String, MachineState> _machines = {};
  final Map<String, VoidCallback> _listeners = {};
  final Map<String, List<SessionRef>> _cachedSessions = {};
  final Set<SessionKey> _pinned = {};
  final Map<SessionKey, int> _seen = {};
  final Map<SessionKey, String> _previews = {};
  bool _active = false;
  bool _disposed = false;
  Future<void>? _loadPrefs;
  Future<void> _saved = Future.value();

  bool get active => _active;
  Map<String, MachineState> get machines => Map.unmodifiable(_machines);

  /// The total number of open Inbox items across live machines.
  int get openInboxCount => _machines.values.fold(
    0,
    (total, machine) => total + (machine.inboxBadge?.open ?? 0),
  );

  bool online(String machineId) =>
      _machines[machineId]?.phase == ConnectionPhase.live;
  bool pinned(SessionRef session) => _pinned.contains(session.key);
  bool unread(SessionRef session) =>
      _seen[session.key] != session.term.statusSeq;
  String? preview(SessionRef session) =>
      session.term.status == AgentStatus.blocked
      ? session.term.prompt?.title.characters.take(120).toString()
      : _previews[session.key];

  Future<void> resume() async {
    if (_disposed) return;
    if (_active) {
      _retryAfterContextChange();
      return;
    }
    _active = true;
    await (_loadPrefs ??= _readPrefs());
    if (_active && !_disposed) await _reconcile();
  }

  void pause() {
    if (!_active) return;
    _active = false;
    _stopNetworkWatch();
    for (final id in _machines.keys.toList()) {
      _remove(id);
    }
    if (!_disposed) notifyListeners();
  }

  void _changedStore() {
    if (_active) unawaited(_reconcile());
  }

  void _retryAfterContextChange() {
    if (!_active) return;
    for (final state in _machines.values) {
      state.reconnect();
    }
  }

  void _watchNetwork() {
    if (_network != null) return;
    final changes =
        _networkChanges ??
        (Platform.isAndroid || Platform.isIOS
            ? _networkEvents.receiveBroadcastStream().cast<void>()
            : null);
    _network = changes?.listen((_) => _retryAfterContextChange());
  }

  void _stopNetworkWatch() {
    unawaited(_network?.cancel());
    _network = null;
  }

  Future<void> _reconcile() async {
    final ids = store.machines.map((machine) => machine.id).toSet();
    for (final id in _machines.keys.where((id) => !ids.contains(id)).toList()) {
      _remove(id);
      _cachedSessions.remove(id);
      _pruneSessions(id, const {});
    }
    final pending = <Future<void>>[];
    for (final machine in store.machines) {
      if (_machines.containsKey(machine.id)) continue;
      final state = _create(machine);
      final id = machine.id;
      void changed() {
        if (state.phase == ConnectionPhase.live) {
          _pruneSessions(id, state.terms);
        }
        notifyListeners();
      }

      _machines[id] = state;
      _listeners[id] = changed;
      state.addListener(changed);
      pending.add(state.start());
    }
    if (_machines.isEmpty) {
      _stopNetworkWatch();
    } else {
      _watchNetwork();
    }
    notifyListeners();
    await Future.wait(pending);
  }

  void _remove(String id) {
    final state = _machines.remove(id);
    if (state == null) return;
    if (state.phase == ConnectionPhase.live || state.terms.isNotEmpty) {
      _cachedSessions[id] = _entries(id, state).toList();
    }
    state.removeListener(_listeners.remove(id)!);
    state.dispose();
  }

  void _pruneSessions(String id, Map<int, TermInfo> terms) {
    bool stale(SessionKey key) => key.$1 == id && !terms.containsKey(key.$2);
    final preferences = _pinned.length + _seen.length;
    _pinned.removeWhere(stale);
    _seen.removeWhere((key, _) => stale(key));
    _previews.removeWhere((key, _) => stale(key));
    if (preferences != _pinned.length + _seen.length) _savePrefs();
  }

  Iterable<SessionRef> _entries(String id, MachineState state) sync* {
    final spaces = <int, String>{
      for (final space in state.layout.spaces)
        for (final tab in space.tabs)
          for (final pane in tab.root.panes)
            if (pane.term case final int term) term: space.name,
    };
    for (final term in state.terms.values) {
      if (term.agent == null) continue;
      final folder = term.cwd?.split(RegExp(r'[/\\]+')).lastOrNull;
      yield SessionRef(
        machineId: id,
        term: term,
        space: spaces[term.id] ?? folder,
      );
    }
  }

  List<SessionRef> sessions() => [
    for (final machine in store.machines)
      if (_machines[machine.id] case final state?)
        if (state.phase == ConnectionPhase.live || state.terms.isNotEmpty)
          ..._entries(machine.id, state)
        else
          ..._cachedSessions[machine.id] ?? const []
      else
        ..._cachedSessions[machine.id] ?? const [],
  ];

  List<(AgentGroupKind, List<SessionRef>)> groups() {
    final byMachine = <String, Map<int, SessionRef>>{};
    for (final session in sessions()) {
      (byMachine[session.machineId] ??= {})[session.term.id] = session;
    }
    final byKind = {
      for (final kind in AgentGroupKind.values) kind: <SessionRef>[],
    };
    for (final entry in byMachine.entries) {
      final pinned = _pinned
          .where((key) => key.$1 == entry.key)
          .map((key) => key.$2);
      for (final group in groupAgents(
        entry.value.values.map((session) => session.term),
        pinned.toSet(),
      )) {
        byKind[group.kind]!.addAll(
          group.terms.map((term) => entry.value[term.id]!),
        );
      }
    }
    return [
      for (final entry in byKind.entries)
        if (entry.value.isNotEmpty)
          (entry.key, entry.value..sort(_recentFirst)),
    ];
  }

  void togglePin(SessionRef session) {
    if (!_pinned.remove(session.key)) _pinned.add(session.key);
    _savePrefs();
    notifyListeners();
  }

  void markRead(SessionRef session) {
    if (_seen[session.key] == session.term.statusSeq) return;
    _seen[session.key] = session.term.statusSeq;
    _savePrefs();
    notifyListeners();
  }

  void cachePreview(SessionRef session, String content) {
    final state = _machines[session.machineId];
    if (state == null || !state.terms.containsKey(session.term.id)) return;
    _previews[session.key] = content.characters.take(120).toString();
    notifyListeners();
  }

  Never _offline() => throw const RpcFailure(-32004, 'unavailable');

  Future<JsonObject> call(SessionRef session, String method) async =>
      (_machines[session.machineId] ?? _offline()).call(method, {
        'id': session.term.id,
        if (method == 'send') 'bytes_b64': 'Gw==',
      });

  File? get _file => store.appDir == null
      ? null
      : File('${store.appDir}/mobile_sessions.json');

  Future<void> _readPrefs() async {
    final file = _file;
    if (file == null || !await file.exists()) return;
    try {
      final json = jsonDecode(await file.readAsString()) as JsonObject;
      for (final value in json['pinned'] as List) {
        _pinned.add((value[0] as String, value[1] as int));
      }
      for (final value in json['seen'] as List) {
        _seen[(value[0] as String, value[1] as int)] = value[2] as int;
      }
    } catch (_) {
      _pinned.clear();
      _seen.clear();
    }
  }

  void _savePrefs() {
    final file = _file;
    if (file == null) return;
    final json = jsonEncode({
      'pinned': [
        for (final (machine, id) in _pinned) [machine, id],
      ],
      'seen': [
        for (final entry in _seen.entries)
          [entry.key.$1, entry.key.$2, entry.value],
      ],
    });
    _saved = _saved
        .then((_) async {
          final temp = File('${file.path}.tmp');
          await temp.writeAsString(json, flush: true);
          await temp.rename(file.path);
        })
        .catchError((Object _) {});
  }

  @override
  void dispose() {
    _disposed = true;
    store.removeListener(_changedStore);
    pause();
    super.dispose();
  }
}

int _recentFirst(SessionRef a, SessionRef b) {
  final time = (b.term.statusChangedAt?.millisecondsSinceEpoch ?? 0).compareTo(
    a.term.statusChangedAt?.millisecondsSinceEpoch ?? 0,
  );
  if (time != 0) return time;
  if (a.machineId == b.machineId) {
    final sequence = b.term.statusSeq.compareTo(a.term.statusSeq);
    if (sequence != 0) return sequence;
  }
  return a.machineId.compareTo(b.machineId);
}
