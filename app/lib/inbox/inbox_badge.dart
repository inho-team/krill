import 'dart:async';

import 'package:flutter/foundation.dart';

import '../model/protocol.dart';
import '../src/rust/api/watch/event.dart';

/// Tracks the open Inbox count for one machine connection.
class InboxBadge extends ChangeNotifier {
  /// Starts counting immediately and refreshes after Inbox events or reconnects.
  InboxBadge(this._rpc, Stream<WatchEvent> events, Stream<void> reconnected) {
    _events = events.where((event) => event is WatchEvent_Inbox).listen((_) {
      _timer?.cancel();
      _timer = Timer(const Duration(milliseconds: 500), _refresh);
    });
    _reconnected = reconnected.listen((_) => unawaited(_refresh()));
    unawaited(_refresh());
  }

  final SessionRpc _rpc;
  late final StreamSubscription<WatchEvent> _events;
  late final StreamSubscription<void> _reconnected;
  Timer? _timer;
  Object? _pendingRequest;
  int _open = 0;

  /// The number of open Inbox items, or zero if the last count failed.
  int get open => _open;

  Future<void> _refresh() async {
    _timer?.cancel();
    _timer = null;
    final request = Object();
    _pendingRequest = request;
    int count;
    try {
      final result = await _rpc(
        (session) => session.inboxList(includeDone: false),
      );
      count = result.items.length;
    } catch (_) {
      count = 0;
    }
    if (!identical(_pendingRequest, request)) return;
    _pendingRequest = null;
    if (count == _open) return;
    _open = count;
    notifyListeners();
  }

  /// Cancels pending refreshes and stops listening for events.
  @override
  void dispose() {
    _timer?.cancel();
    _pendingRequest = null;
    unawaited(_events.cancel());
    unawaited(_reconnected.cancel());
    super.dispose();
  }
}
