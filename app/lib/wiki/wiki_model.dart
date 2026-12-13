import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';

import '../model/protocol.dart';
import '../src/rust/api/wiki/views.dart';
import '../src/rust/api/wiki_share.dart';
import '../src/rust/api/watch/event.dart';

/// Whether [event] can change the wiki listing or the share state.
bool isWikiShareEvent(WatchEvent event) => switch (event) {
  WatchEvent_Wiki() ||
  WatchEvent_WikiSynced() ||
  WatchEvent_HostsChanged() => true,
  _ => false,
};

Future<JsonObject> readShareStatus(JsonRpc call) async {
  try {
    return await call('wiki.share_status', {});
  } on RpcFailure catch (error) {
    if (error.code != -32601) rethrow;
    return {'enabled': false};
  }
}

/// Throws `wiki_review_curator_changed` unless the daemon behind [call]
/// is the current curator.
Future<void> ensureLocalCurator(JsonRpc call) async {
  final curator = await call('wiki.curator_show', {});
  final hosts = await call('hosts.list', {});
  if (curator['host_id'] != hosts['self_id']) {
    throw const RpcFailure(-32000, 'wiki_review_curator_changed');
  }
}

Future<WikiShareView> loadWikiShare(JsonRpc call, String appDir) async {
  final status = await readShareStatus(call);
  final hosts = status['enabled'] == true
      ? await call('hosts.list', {})
      : {'self_id': '', 'hosts': []};
  return wikiShareView(
    statusJson: jsonEncode(status),
    rosterJson: jsonEncode(hosts),
    appDir: appDir,
    now: DateTime.now().millisecondsSinceEpoch,
  );
}

/// Loads the list when opened. The owner disposes the model when the view closes.
class WikiModel extends ChangeNotifier {
  WikiModel(this.rpc, Stream<WatchEvent> events, {this.loadShare}) {
    _events = events.where(isWikiShareEvent).listen((_) {
      unawaited(reload());
    });
    unawaited(reload());
  }

  final SessionRpc rpc;
  final Future<WikiShareView> Function()? loadShare;
  WikiShareView? _share;
  BranchChoice? _branch;
  Object? _shareError;
  WikiShareView? get share => _share;
  Object? get shareError => _shareError;
  BranchChoice? get branch => _branch;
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
  int? get pendingBatch =>
      loadShare != null && _share?.enabled != false ? null : _pendingBatch;
  String get query => _query;
  bool get loading =>
      query.isEmpty ? _listRequest != null : _searchRequest != null;
  Object? get error => query.isEmpty ? _listError : _searchError;

  void selectBranch(BranchChoice? choice) {
    if (_branch?.id == choice?.id) {
      if (_query.isNotEmpty) search('');
      return;
    }
    _branch = choice;
    _pages = const [];
    search('');
    unawaited(reload());
  }

  Future<void> reload() async {
    if (_disposed) return;
    final request = Object();
    _listRequest = request;
    _listError = null;
    notifyListeners();

    try {
      if (loadShare case final load?) {
        try {
          final share = await load();
          if (!identical(_listRequest, request)) return;
          _share = share;
          _shareError = null;
          final selected = _branch?.id;
          _branch = share.branches
              .where((item) => item.id == selected)
              .firstOrNull;
        } catch (error) {
          if (!identical(_listRequest, request)) return;
          _shareError = error;
        }
      }
      final branch = _branch?.branch;
      final result = await rpc((session) => session.wikiList(branch: branch));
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

  /// Reads [path] from the selected branch, or from the search hit's
  /// [branch] when [fromSearch] is set.
  Future<String?> show(
    String path, {
    WikiBranch? branch,
    bool fromSearch = false,
  }) async {
    final selected = fromSearch ? branch : _branch?.branch;
    final result = await rpc(
      (session) =>
          session.wikiShow(path: path, hashOnly: false, branch: selected),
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
    _share = null;
    _branch = null;
    unawaited(_events.cancel());
    super.dispose();
  }
}
