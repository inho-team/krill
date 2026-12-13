import 'dart:async';

import 'package:flutter/foundation.dart';

import '../model/protocol.dart';
import '../src/rust/api/wiki/views.dart';
import '../src/rust/api/watch/event.dart';

/// Loads the list when opened. The owner disposes the model when the view closes.
class WikiModel extends ChangeNotifier {
  WikiModel(this.rpc, Stream<WatchEvent> events) {
    _events = events.where((event) => event is WatchEvent_Wiki).listen((_) {
      unawaited(reload());
    });
    unawaited(reload());
  }

  final SessionRpc rpc;
  late final StreamSubscription<WatchEvent> _events;
  Timer? _searchTimer;
  Object? _listRequest;
  Object? _searchRequest;
  bool _disposed = false;
  List<WikiPageView> _pages = const [];
  List<WikiHitView> _hits = const [];
  int? _pendingBatch;
  String _query = '';
  Object? _listError;
  Object? _searchError;

  List<WikiPageView> get pages => _pages;
  List<WikiHitView> get hits => _hits;
  int? get pendingBatch => _pendingBatch;
  String get query => _query;
  bool get loading =>
      query.isEmpty ? _listRequest != null : _searchRequest != null;
  Object? get error => query.isEmpty ? _listError : _searchError;

  Future<void> reload() async {
    if (_disposed) return;
    final request = Object();
    _listRequest = request;
    _listError = null;
    notifyListeners();

    try {
      final result = await rpc((session) => session.wikiList());
      if (!identical(_listRequest, request)) return;
      _pages = List.unmodifiable(result.pages);
      _pendingBatch = result.pendingBatch;
    } catch (error) {
      if (!identical(_listRequest, request)) return;
      _listError = error;
    }
    _listRequest = null;
    notifyListeners();
  }

  void search(String q) {
    if (_disposed) return;
    _searchTimer?.cancel();
    _query = q.trim();
    _hits = const [];
    _searchError = null;
    _searchRequest = null;
    if (_query.isNotEmpty) {
      final request = Object();
      _searchRequest = request;
      final query = _query;
      _searchTimer = Timer(const Duration(milliseconds: 250), () {
        unawaited(_runSearch(request, query));
      });
    }
    notifyListeners();
  }

  Future<void> _runSearch(Object request, String query) async {
    try {
      final hits = await rpc(
        (session) => session.wikiSearch(query: query, limit: 30),
      );
      if (!identical(_searchRequest, request)) return;
      _hits = List.unmodifiable(hits);
    } catch (error) {
      if (!identical(_searchRequest, request)) return;
      _searchError = error;
    }
    _searchRequest = null;
    notifyListeners();
  }

  Future<String?> show(String path) async {
    final result = await rpc(
      (session) => session.wikiShow(path: path, hashOnly: false),
    );
    return result.content;
  }

  @override
  void dispose() {
    _disposed = true;
    _searchTimer?.cancel();
    _searchRequest = null;
    _listRequest = null;
    _pages = const [];
    _hits = const [];
    unawaited(_events.cancel());
    super.dispose();
  }
}
