import 'dart:async';

import 'package:flutter/foundation.dart';

import '../model/event_filter.dart';
import '../model/protocol.dart';

/// Tracks the open Inbox count for one machine connection.
class InboxBadge extends ChangeNotifier {
  /// Starts counting immediately and refreshes after Inbox events or reconnects.
  InboxBadge(this._call, Stream<JsonObject> raw, Stream<void> reconnected) {
    _events = eventsOf(raw, const {'inbox'}).listen((_) {
      _timer?.cancel();
      _timer = Timer(const Duration(milliseconds: 500), _refresh);
    });
    _reconnected = reconnected.listen((_) => unawaited(_refresh()));
    unawaited(_refresh());
  }

  final JsonRpc _call;
  late final StreamSubscription<JsonObject> _events;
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
      final result = await _call('bots.inbox_list', const {
        'include_done': false,
      });
      count = (result['items'] as List).length;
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
