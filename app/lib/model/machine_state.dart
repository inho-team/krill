import 'dart:async';
import 'dart:convert';

import '../editor/protocol.dart';

import 'package:flutter/foundation.dart';
import 'package:flutter_rust_bridge/flutter_rust_bridge.dart';

import '../inbox/inbox_badge.dart';
import '../src/rust/api/session.dart';
import '../src/rust/api/watch.dart';
import '../src/rust/api/watch/event.dart';
import 'protocol.dart';

enum ConnectionPhase { connecting, live, reconnecting }

/// Mirrors one machine for the UI on top of a Rust [MachineWatch].
///
/// The connection, retry and refresh logic lives in Rust; this class turns
/// its updates into Dart models and keeps unchanged terminals identical so
/// widgets can skip rebuilding them.
class MachineState extends ChangeNotifier {
  MachineState({required MachineWatch Function() watch}) : _createWatch = watch;

  final MachineWatch Function() _createWatch;
  MachineWatch? _watch;
  StreamSubscription<WatchUpdate>? _updates;
  Map<int, WatchTerm> _sources = const {};
  Map<int, TermInfo> _terms = const {};
  String? _layoutJson;
  Layout _layout = const Layout();
  ConnectionPhase _phase = ConnectionPhase.connecting;
  bool _waitingToRetry = false;
  Session? _session;
  BigInt? _sessionGeneration;
  bool _started = false;
  bool _disposed = false;
  Object? _lastError;
  StreamController<JsonObject>? _rawEvents;
  StreamController<WatchEvent>? _events;
  StreamController<void>? _reconnected;
  // Rust reports a reconnect before the live state it belongs to.
  bool _pendingReconnected = false;
  InboxBadge? _inboxBadge;

  /// Daemon events as decoded JSON, for desktop readers of kinds that have
  /// no typed form. Lines are decoded only while this has a listener.
  Stream<JsonObject> get rawEvents => _disposed
      ? _rawEvents?.stream ?? const Stream.empty()
      : (_rawEvents ??= StreamController.broadcast()).stream;

  /// Daemon events that Rust decoded, for shared and mobile readers.
  Stream<WatchEvent> get events => _disposed
      ? _events?.stream ?? const Stream.empty()
      : (_events ??= StreamController.broadcast()).stream;
  Stream<DocEvent> get docEvents => events.docEvents;
  Stream<void> get reconnected => _disposed
      ? _reconnected?.stream ?? const Stream.empty()
      : (_reconnected ??= StreamController.broadcast()).stream;

  /// The Inbox badge for the live connection, if any.
  InboxBadge? get inboxBadge => _inboxBadge;

  Map<int, TermInfo> get terms => _terms;
  Layout get layout => _layout;
  ConnectionPhase get phase => _phase;
  bool get waitingToRetry => _waitingToRetry;
  Session? get session => _session;
  Object? get lastError => _lastError;

  Future<void> start() async {
    if (_started || _disposed) return;
    _started = true;
    final watch = _createWatch();
    _watch = watch;
    _updates = watch.start().listen(
      _handle,
      onError: (Object error) {
        if (_disposed) return;
        _lastError = error;
        notifyListeners();
      },
    );
  }

  void reconnect() {
    if (!_disposed) _watch?.reconnect();
  }

  Future<JsonObject> call(String method, [JsonObject params = const {}]) async {
    final current = _session;
    if (current == null || _phase != ConnectionPhase.live || _disposed) {
      throw const RpcFailure(-32004, 'unavailable');
    }
    return _call(current, method, params);
  }

  /// Runs [body] on the live session, turning `rpc:` bridge errors into
  /// [RpcFailure].
  ///
  /// Throws `RpcFailure(-32004, 'unavailable')` when the machine is not live.
  /// Other bridge errors (`decode:`, `range:`) stay [AnyhowException].
  Future<T> rpc<T>(Future<T> Function(Session session) body) async {
    final current = _session;
    if (current == null || _phase != ConnectionPhase.live || _disposed) {
      throw const RpcFailure(-32004, 'unavailable');
    }
    try {
      return await body(current);
    } on AnyhowException catch (error) {
      final failure = RpcFailure.parse(error.message);
      if (failure != null) throw failure;
      rethrow;
    }
  }

  void acceptLayout(Layout layout) {
    if (_disposed || layout.rev < _layout.rev) return;
    _layout = layout;
    notifyListeners();
    _watch?.acceptLayout(json: jsonEncode(layout.toJson()));
  }

  Future<void> refreshTerm(int id) {
    final watch = _watch;
    if (watch == null || _phase != ConnectionPhase.live || _disposed) {
      throw const RpcFailure(-32004, 'unavailable');
    }
    return _refresh(watch, id);
  }

  void _handle(WatchUpdate update) {
    // Rust closes in the background, so updates can trail dispose().
    if (_disposed) return;
    switch (update) {
      case WatchUpdate_State(:final field0):
        _apply(field0);
      case WatchUpdate_Event(:final raw, :final typed):
        if (typed != null) _events?.add(typed);
        _forward(raw);
      case WatchUpdate_Reconnected():
        _pendingReconnected = true;
    }
  }

  void _apply(WatchSnapshot snapshot) {
    _lastError = snapshot.lastError;
    _terms = _merge(snapshot.terms);
    _applyLayout(snapshot.layoutJson);
    _waitingToRetry = snapshot.waitingToRetry;
    _phase = switch (snapshot.phase) {
      WatchPhase.connecting => ConnectionPhase.connecting,
      WatchPhase.live => ConnectionPhase.live,
      WatchPhase.reconnecting => ConnectionPhase.reconnecting,
    };
    if (_phase == ConnectionPhase.live) {
      _refreshSession(snapshot.generation);
      // Listeners call back right away, so they must see the live state;
      // broadcast before attaching the new badge, which counts on its own.
      if (_pendingReconnected) {
        _pendingReconnected = false;
        _reconnected?.add(null);
      }
      if (_session != null) {
        _inboxBadge ??= InboxBadge(rpc, events, reconnected)
          ..addListener(notifyListeners);
      }
    } else {
      _disposeInboxBadge();
    }
    notifyListeners();
  }

  Map<int, TermInfo> _merge(List<WatchTerm> incoming) {
    final sources = <int, WatchTerm>{};
    final terms = <int, TermInfo>{};
    for (final term in incoming) {
      final previous = _sources[term.id];
      final reused = _terms[term.id];
      sources[term.id] = term;
      terms[term.id] =
          previous != null && reused != null && _sameTerm(previous, term)
          ? reused
          : TermInfo.fromWatch(term);
    }
    _sources = sources;
    return Map.unmodifiable(terms);
  }

  void _applyLayout(String? json) {
    if (json == null || json == _layoutJson) return;
    _layoutJson = json;
    try {
      final layout = Layout.fromJson(jsonDecode(json) as JsonObject);
      // A layout accepted locally may be newer than the one Rust reports.
      if (layout.rev >= _layout.rev) _layout = layout;
    } catch (error) {
      _lastError = error;
    }
  }

  void _refreshSession(BigInt generation) {
    if (generation == _sessionGeneration) return;
    final next = _watch?.session();
    // Borrowed sessions do not own the connection, so disposing only frees
    // the handle.
    _session?.dispose();
    _session = next;
    _sessionGeneration = next == null ? null : generation;
  }

  void _forward(String line) {
    if (_rawEvents?.hasListener != true) return;
    final JsonObject event;
    try {
      event = jsonDecode(line) as JsonObject;
    } catch (error) {
      _lastError = error;
      return;
    }
    _rawEvents?.add(Map.unmodifiable(event));
  }

  void _disposeInboxBadge() {
    _inboxBadge?.dispose();
    _inboxBadge = null;
  }

  @override
  void dispose() {
    _disposed = true;
    _disposeInboxBadge();
    unawaited(_updates?.cancel());
    _updates = null;
    _watch?.close();
    _watch?.dispose();
    _watch = null;
    _session?.dispose();
    _session = null;
    unawaited(_rawEvents?.close());
    unawaited(_events?.close());
    unawaited(_reconnected?.close());
    super.dispose();
  }
}

bool _sameTerm(WatchTerm a, WatchTerm b) =>
    a.id == b.id &&
    a.label == b.label &&
    a.agent == b.agent &&
    a.cwd == b.cwd &&
    a.state == b.state &&
    a.status == b.status &&
    a.statusSeq == b.statusSeq &&
    a.cols == b.cols &&
    a.rows == b.rows &&
    a.sizeMode == b.sizeMode &&
    a.restoreAtMs == b.restoreAtMs &&
    a.exitCode == b.exitCode &&
    a.exitSignal == b.exitSignal &&
    a.statusChangedAtMs == b.statusChangedAtMs &&
    _samePrompt(a.prompt, b.prompt);

// The generated `==` compares the list fields by reference.
bool _samePrompt(WatchPrompt? a, WatchPrompt? b) {
  if (a == null || b == null) return a == b;
  if (a.kind != b.kind ||
      a.title != b.title ||
      a.fingerprint != b.fingerprint ||
      !listEquals(a.body, b.body) ||
      a.options.length != b.options.length) {
    return false;
  }
  for (var i = 0; i < a.options.length; i++) {
    final left = a.options[i];
    final right = b.options[i];
    if (left.index != right.index || left.label != right.label) return false;
  }
  return true;
}

Future<void> _refresh(MachineWatch watch, int id) async {
  try {
    await watch.refreshTerm(id: id);
  } on AnyhowException catch (error) {
    final failure = RpcFailure.parse(error.message);
    if (failure != null) throw failure;
    rethrow;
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
