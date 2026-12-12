import 'dart:async';

import 'package:krill_app/src/rust/api/session.dart';
import 'package:krill_app/src/rust/api/watch.dart';

/// A scripted [MachineWatch] that tests drive with [emit].
class FakeMachineWatch implements MachineWatch {
  final _updates = StreamController<WatchUpdate>();

  /// What [session] lends; null while the fake is not connected.
  Session? liveSession;
  int sessionCalls = 0;
  final List<int> refreshed = [];
  final List<String> acceptedLayouts = [];
  Object? refreshError;
  int reconnects = 0;
  bool started = false;
  bool closed = false;
  bool disposed = false;

  void emit(WatchUpdate update) {
    if (!_updates.isClosed) _updates.add(update);
  }

  @override
  Stream<WatchUpdate> start() {
    started = true;
    return _updates.stream;
  }

  @override
  Session? session() {
    sessionCalls++;
    return liveSession;
  }

  @override
  void reconnect() => reconnects++;

  @override
  Future<void> refreshTerm({required int id}) async {
    refreshed.add(id);
    if (refreshError case final error?) throw error;
  }

  @override
  void acceptLayout({required String json}) => acceptedLayouts.add(json);

  @override
  void close() => closed = true;

  @override
  void dispose() => disposed = true;

  @override
  bool get isDisposed => disposed;
}
