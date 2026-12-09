import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_rust_bridge/flutter_rust_bridge.dart';

import '../src/rust/api/session.dart';
import 'protocol.dart';

enum ConnectionPhase { connecting, live, reconnecting }

class MachineState extends ChangeNotifier {
  MachineState({required Future<Session> Function() open})
    : _openSession = open;

  final Future<Session> Function() _openSession;
  final Map<int, TermInfo> _terms = {};
  Layout _layout = const Layout();
  ConnectionPhase _phase = ConnectionPhase.connecting;
  Session? _session;
  StreamSubscription<void>? _events;
  Timer? _retry;
  int _generation = 0;
  bool _started = false;
  bool _disposed = false;
  bool _waitingForSnapshot = false;
  Object? _lastError;

  Map<int, TermInfo> get terms => Map.unmodifiable(_terms);
  Layout get layout => _layout;
  ConnectionPhase get phase => _phase;
  Session? get session => _session;
  Object? get lastError => _lastError;

  Future<void> start() async {
    if (_started || _disposed) return;
    _started = true;
    await _subscribe();
  }

  Future<JsonObject> call(String method, [JsonObject params = const {}]) async {
    final current = _session;
    if (current == null || _phase != ConnectionPhase.live || _disposed) {
      throw const RpcFailure(-32004, 'unavailable');
    }
    return _call(current, method, params);
  }

  void acceptLayout(Layout layout) {
    if (_disposed || layout.rev < _layout.rev) return;
    _layout = layout;
    notifyListeners();
  }

  Future<void> refreshTerm(int id) async {
    final generation = _generation;
    final result = await call('ls');
    if (!_current(generation)) return;
    _updateTerm(result, id);
    notifyListeners();
  }

  Future<void> _subscribe() async {
    final generation = ++_generation;
    try {
      final connected = await _openSession();
      if (!_current(generation)) {
        connected.dispose();
        return;
      }
      final old = _session;
      _session = connected;
      if (!identical(old, connected)) old?.dispose();
      _waitingForSnapshot = true;
      _events = connected
          .events()
          .asyncMap((line) async {
            if (!_current(generation)) return;
            try {
              final event = Event.fromJson(jsonDecode(line) as JsonObject);
              await _handle(connected, generation, event);
            } catch (error) {
              if (_current(generation)) _lastError = error;
            }
          })
          .listen(
            (_) {},
            onError: (Object error) => _lost(generation, error),
            onDone: () => _lost(generation),
          );
    } on Exception catch (error) {
      _lost(generation, error);
    }
  }

  Future<void> _handle(Session session, int generation, Event event) async {
    if (event.kind == EventKind.snapshot) {
      Layout? layout;
      Object? layoutError;
      try {
        layout = Layout.fromJson(await _call(session, 'layout.get', const {}));
      } catch (error) {
        layoutError = error;
      }
      if (!_current(generation)) return;
      final fresh = {for (final term in event.terms) term.id: _timestamp(term)};
      _terms
        ..clear()
        ..addAll(fresh);
      if (layout != null && layout.rev >= _layout.rev) _layout = layout;
      _phase = ConnectionPhase.live;
      _waitingForSnapshot = false;
      _lastError = layoutError;
      notifyListeners();
      return;
    }
    if (event.kind == EventKind.missed) _waitingForSnapshot = true;
    if (_waitingForSnapshot) return;

    switch (event.kind) {
      case EventKind.created ||
          EventKind.status ||
          EventKind.size ||
          EventKind.exited ||
          EventKind.agent:
        final id = event.id;
        if (id == null) return;
        final result = await _call(session, 'ls', const {});
        if (!_current(generation)) return;
        _updateTerm(result, id);
        notifyListeners();
      case EventKind.layout:
        if (event.rev != null && event.rev! <= _layout.rev) return;
        final result = await _call(session, 'layout.get', const {});
        if (_current(generation)) acceptLayout(Layout.fromJson(result));
      case EventKind.snapshot || EventKind.missed || EventKind.other:
        break;
    }
  }

  TermInfo _timestamp(TermInfo term, {bool observingEvent = false}) {
    final old = _terms[term.id];
    if (old == null) {
      return observingEvent && term.status != null
          ? term.withStatusTime(DateTime.now())
          : term;
    }
    return term.withStatusTime(
      old.status == term.status ? old.statusChangedAt : DateTime.now(),
    );
  }

  void _updateTerm(JsonObject result, int id) {
    final entries = (result['terms'] as List<dynamic>).cast<JsonObject>();
    final item = entries.where((entry) => entry['id'] == id).firstOrNull;
    if (item == null) {
      _terms.remove(id);
    } else {
      _terms[id] = _timestamp(TermInfo.fromJson(item), observingEvent: true);
    }
  }

  bool _current(int generation) => !_disposed && generation == _generation;

  void _lost(int generation, [Object? error]) {
    if (!_current(generation)) return;
    _generation++;
    unawaited(_events?.cancel());
    _events = null;
    _lastError = error;
    _phase = ConnectionPhase.reconnecting;
    notifyListeners();
    _retry?.cancel();
    _retry = Timer(const Duration(seconds: 1), () => unawaited(_subscribe()));
  }

  @override
  void dispose() {
    _disposed = true;
    _retry?.cancel();
    unawaited(_events?.cancel());
    _session?.dispose();
    super.dispose();
  }
}

Future<JsonObject> _call(
  Session session,
  String method,
  JsonObject params,
) async {
  try {
    final body = await session.call(
      method: method,
      paramsJson: jsonEncode(params),
    );
    return jsonDecode(body) as JsonObject;
  } on AnyhowException catch (error) {
    final failure = RpcFailure.parse(error.message);
    if (failure != null) throw failure;
    rethrow;
  }
}
