import 'dart:async';

import 'package:flutter/foundation.dart';

import '../model/action_key.dart';
import '../model/protocol.dart';
import '../src/rust/api/inbox/views.dart';
import '../src/rust/api/watch/event.dart';

/// What the Inbox needs to know about an item beyond its wire fields.
extension InboxItemReview on InboxItemView {
  /// Whether the item waits for a review the user must open.
  bool get needsReview =>
      doneAt == null &&
      (kind == 'wiki_batch' ||
          kind == 'bot_memory' ||
          kind == 'decision' ||
          wikiEditId != null);
}

/// Keeps or reverts the rejected replica edit that [item] announces.
Future<void> resolveWikiEdit(
  SessionRpc rpc,
  InboxItemView item, {
  required bool revert,
}) async {
  final id = item.wikiEditId;
  if (id == null) return;
  await rpc((session) => session.wikiEditResolve(id: id, revert: revert));
}

/// Marks [item] done on the daemon and returns the stored item.
Future<InboxItemView> markInboxDone(SessionRpc rpc, InboxItemView item) =>
    callOnce<InboxItemView>(
      rpc,
      (session, key) =>
          session.inboxDone(requestId: key.requestId, id: item.id),
    );

/// Owns the list subscription. Call [reload] when the Inbox first opens.
class InboxModel extends ChangeNotifier {
  InboxModel(this._rpc, Stream<WatchEvent> events) {
    _events = events.where((event) => event is WatchEvent_Inbox).listen((_) {
      unawaited(reload());
    });
  }

  final SessionRpc _rpc;
  late final StreamSubscription<WatchEvent> _events;
  List<InboxItemView> _items = const [];
  Object? _request;
  Object? _error;
  bool _disposed = false;
  bool showDone = false;

  List<InboxItemView> get items => _items;
  Object? get error => _error;
  bool get loading => _request != null;

  Future<void> reload() async {
    if (_disposed) return;
    final request = Object();
    _request = request;
    _error = null;
    notifyListeners();

    try {
      final result = await _rpc(
        (session) => session.inboxList(includeDone: showDone),
      );
      if (!identical(_request, request)) return;
      final items = [...result.items]
        ..sort((a, b) {
          final order = b.createdAt.compareTo(a.createdAt);
          return order == 0 ? b.id.compareTo(a.id) : order;
        });
      _items = List.unmodifiable(items);
    } catch (error) {
      if (!identical(_request, request)) return;
      _error = error;
    }
    _request = null;
    notifyListeners();
  }

  Future<void> done(InboxItemView item) async {
    if (_disposed) return;
    final completed = await markInboxDone(_rpc, item);
    if (_disposed) return;
    _items = List.unmodifiable([
      for (final item in _items)
        if (item.id != completed.id) item else if (showDone) completed,
    ]);
    await reload();
  }

  @override
  void dispose() {
    _disposed = true;
    _request = null;
    _items = const [];
    _error = null;
    unawaited(_events.cancel());
    super.dispose();
  }
}
