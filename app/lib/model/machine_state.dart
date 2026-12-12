import 'dart:async';
import 'dart:convert';

import '../editor/protocol.dart';

import 'package:flutter/foundation.dart';
import 'package:flutter_rust_bridge/flutter_rust_bridge.dart';

import '../bridge/subscription.dart';
import '../inbox/inbox_badge.dart';
import '../src/rust/api/session.dart';
import 'protocol.dart';

enum ConnectionPhase { connecting, live, reconnecting }

class MachineState extends ChangeNotifier {
  MachineState({
    required Future<Session> Function() open,
    this.retryDelay = const Duration(seconds: 1),
    this.adaptiveRetry = false,
  }) : _openSession = open;

  static const _mobileRetrySeconds = [1, 2, 5, 15, 30, 60];

  final Future<Session> Function() _openSession;
  final Duration retryDelay;
  final bool adaptiveRetry;
  final Map<int, TermInfo> _terms = {};
  final Set<int> _dirtyTerms = {};
  Future<void>? _termRefresh;
  bool _refreshAll = false;
  bool _layoutDirty = false;
  bool _loadingLayout = false;
  int _snapshotEpoch = 0;
  Layout _layout = const Layout();
  ConnectionPhase _phase = ConnectionPhase.connecting;
  Session? _session;
  StreamSubscription<String>? _events;
  Timer? _retry;
  int _retryStep = 0;
  int _generation = 0;
  bool _started = false;
  bool _disposed = false;
  bool _waitingForSnapshot = false;
  Object? _lastError;
  StreamController<JsonObject>? _rawEvents;
  StreamController<void>? _reconnected;
  InboxBadge? _inboxBadge;

  Stream<JsonObject> get rawEvents => _disposed
      ? _rawEvents?.stream ?? const Stream.empty()
      : (_rawEvents ??= StreamController.broadcast()).stream;
  Stream<DocEvent> get docEvents =>
      rawEvents.where((event) => event['type'] == 'doc').map(DocEvent.fromJson);
  Stream<void> get reconnected => _disposed
      ? _reconnected?.stream ?? const Stream.empty()
      : (_reconnected ??= StreamController.broadcast()).stream;

  /// The Inbox badge for the live connection, if any.
  InboxBadge? get inboxBadge => _inboxBadge;

  Map<int, TermInfo> get terms => Map.unmodifiable(_terms);
  Layout get layout => _layout;
  ConnectionPhase get phase => _phase;
  bool get waitingToRetry => _retry != null;
  Session? get session => _session;
  Object? get lastError => _lastError;

  Future<void> start() async {
    if (_started || _disposed) return;
    _started = true;
    await _subscribe();
  }

  void reconnect() {
    _retryStep = 0;
    if (_retry != null) _retryNow();
  }

  void _retryNow() {
    _retry?.cancel();
    _retry = null;
    if (_disposed) return;
    if (adaptiveRetry) notifyListeners();
    unawaited(_subscribe());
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

  Future<void> refreshTerm(int id) {
    if (_session == null || _phase != ConnectionPhase.live || _disposed) {
      throw const RpcFailure(-32004, 'unavailable');
    }
    return _queueTermRefresh(id);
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
      _events = subscriptionLines(connected.events).listen(
        (line) {
          if (!_current(generation)) return;
          try {
            _handle(generation, Event.fromJson(jsonDecode(line) as JsonObject));
          } catch (error) {
            if (_waitingForSnapshot) {
              _lost(generation, error);
            } else {
              _lastError = error;
            }
          }
        },
        onError: (Object error) => _lost(generation, error),
        onDone: () => _lost(generation),
      );
    } on Exception catch (error) {
      _lost(generation, error);
    }
  }

  void _handle(int generation, Event event) {
    _rawEvents?.add(event.raw);
    if (event.kind == EventKind.snapshot) {
      final reconnecting = _phase == ConnectionPhase.reconnecting;
      _snapshotEpoch++;
      _dirtyTerms.clear();
      _refreshAll = false;
      final fresh = {for (final term in event.terms) term.id: _timestamp(term)};
      _terms
        ..clear()
        ..addAll(fresh);
      _phase = ConnectionPhase.live;
      _retryStep = 0;
      _waitingForSnapshot = false;
      _lastError = null;
      _queueLayoutRefresh();
      // Broadcast before attaching the new badge, which already counts on start.
      if (reconnecting) _reconnected?.add(null);
      _inboxBadge ??= InboxBadge(call, rawEvents, reconnected)
        ..addListener(notifyListeners);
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
        if (event.kind == EventKind.status && event.seq != null) {
          final old = _terms[id] ?? TermInfo(id: id);
          if (event.seq! >= old.statusSeq) {
            _terms[id] = old.withStatus(
              event.status,
              event.seq!,
              old.status == event.status ? old.statusChangedAt : DateTime.now(),
            );
            notifyListeners();
          }
        }
        if (_current(generation)) unawaited(_queueTermRefresh(id));
      case EventKind.layout:
        if (event.rev == null || event.rev! > _layout.rev) {
          _queueLayoutRefresh();
        }
      case EventKind.snapshot ||
          EventKind.missed ||
          EventKind.doc ||
          EventKind.other:
        break;
    }
  }

  Future<void> _queueTermRefresh(int id) {
    _markDirtyTerms([id]);
    if (_termRefresh case final current?) return current;

    final refresh = Future<void>.microtask(_drainTermRefreshes);
    _termRefresh = refresh;
    // Event-driven refreshes may have no caller awaiting the result.
    unawaited(refresh.then<void>((_) {}, onError: (Object _, StackTrace _) {}));
    return refresh;
  }

  void _markDirtyTerms(Iterable<int> ids) {
    if (_refreshAll) return;
    _dirtyTerms.addAll(ids);
    if (_dirtyTerms.length >= 4096) {
      _refreshAll = true;
      _dirtyTerms.clear();
    }
  }

  Future<void> _drainTermRefreshes() async {
    try {
      while (!_disposed && (_refreshAll || _dirtyTerms.isNotEmpty)) {
        final session = _session;
        if (session == null || _phase != ConnectionPhase.live) break;
        final generation = _generation;
        final epoch = _snapshotEpoch;
        final all = _refreshAll;
        final pending = Set<int>.of(_dirtyTerms);
        _refreshAll = false;
        _dirtyTerms.clear();
        try {
          final result = await _call(session, 'ls', const {});
          if (!_current(generation) || epoch != _snapshotEpoch) continue;
          final entries = (result['terms'] as List<dynamic>).cast<JsonObject>();
          final fresh = {
            for (final entry in entries)
              if (all || pending.contains(entry['id']))
                entry['id'] as int: TermInfo.fromJson(entry),
          };
          final updated = all ? {..._terms.keys, ...fresh.keys} : pending;
          for (final id in updated) {
            final term = fresh[id];
            final old = _terms[id];
            final changedDuringRead = _refreshAll || _dirtyTerms.contains(id);
            if (term == null) {
              if (!changedDuringRead) _terms.remove(id);
            } else if (old != null &&
                (term.statusSeq < old.statusSeq ||
                    (changedDuringRead && term.statusSeq == old.statusSeq))) {
              _terms[id] = term.withStatus(
                old.status,
                old.statusSeq,
                old.statusChangedAt,
              );
            } else {
              _terms[id] = _timestamp(term, observingEvent: true);
            }
          }
          notifyListeners();
        } catch (error) {
          if (!_current(generation) || epoch != _snapshotEpoch) continue;
          _lastError = error;
          _refreshAll = _refreshAll || all;
          if (_refreshAll) {
            _dirtyTerms.clear();
          } else {
            _markDirtyTerms(pending);
          }
          rethrow;
        }
      }
    } finally {
      _termRefresh = null;
    }
  }

  void _queueLayoutRefresh() {
    _layoutDirty = true;
    if (!_loadingLayout) unawaited(_drainLayoutRefreshes());
  }

  Future<void> _drainLayoutRefreshes() async {
    _loadingLayout = true;
    try {
      while (!_disposed && _layoutDirty) {
        final session = _session;
        if (session == null || _phase != ConnectionPhase.live) break;
        final generation = _generation;
        _layoutDirty = false;
        try {
          final result = await _call(session, 'layout.get', const {});
          if (_current(generation)) acceptLayout(Layout.fromJson(result));
        } catch (error) {
          if (_current(generation)) _lastError = error;
        }
      }
    } finally {
      _loadingLayout = false;
    }
  }

  TermInfo _timestamp(TermInfo term, {bool observingEvent = false}) {
    final old = _terms[term.id];
    final time = old == null
        ? (observingEvent && term.status != null ? DateTime.now() : null)
        : (old.status == term.status ? old.statusChangedAt : DateTime.now());
    return term.withStatus(term.status, term.statusSeq, time);
  }

  bool _current(int generation) => !_disposed && generation == _generation;

  void _lost(int generation, [Object? error]) {
    if (!_current(generation)) return;
    _generation++;
    unawaited(_events?.cancel());
    _events = null;
    _dirtyTerms.clear();
    _refreshAll = false;
    _layoutDirty = false;
    _lastError = error;
    _phase = ConnectionPhase.reconnecting;
    _disposeInboxBadge();
    _retry?.cancel();
    _retry = Timer(_nextRetryDelay(), _retryNow);
    notifyListeners();
  }

  Duration _nextRetryDelay() {
    if (!adaptiveRetry) return retryDelay;
    final delay = Duration(seconds: _mobileRetrySeconds[_retryStep]);
    if (_retryStep < _mobileRetrySeconds.length - 1) _retryStep++;
    return delay;
  }

  void _disposeInboxBadge() {
    _inboxBadge?.dispose();
    _inboxBadge = null;
  }

  @override
  void dispose() {
    _disposed = true;
    _disposeInboxBadge();
    _retry?.cancel();
    unawaited(_events?.cancel());
    _session?.dispose();
    unawaited(_rawEvents?.close());
    unawaited(_reconnected?.close());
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
