import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';

import '../model/event_filter.dart';
import '../model/protocol.dart';
import '../src/rust/api/wiki_share.dart';

const wikiShareEvents = {'wiki', 'wiki.synced', 'hosts.changed'};

Future<JsonObject> readShareStatus(JsonRpc call) async {
  try {
    return await call('wiki.share_status', {});
  } on RpcFailure catch (error) {
    if (error.code != -32601) rethrow;
    return {'enabled': false};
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

class WikiPage {
  const WikiPage({
    required this.path,
    required this.title,
    required this.summary,
  });

  final String path;
  final String title;
  final String summary;

  factory WikiPage.fromJson(JsonObject json) => WikiPage(
    path: json['path'] as String,
    title: json['title'] as String,
    summary: json['summary'] as String,
  );
}

class WikiHit {
  const WikiHit({
    required this.path,
    required this.title,
    required this.snippet,
    this.branch,
  });

  final String path;
  final String title;
  final String snippet;
  final JsonObject? branch;

  factory WikiHit.fromJson(JsonObject json) => WikiHit(
    path: json['path'] as String,
    title: json['title'] as String,
    snippet: json['snippet'] as String,
    branch: json['branch'] as JsonObject?,
  );
}

/// Loads the list when opened. The owner disposes the model when the view closes.
class WikiModel extends ChangeNotifier {
  WikiModel(this.call, Stream<JsonObject> raw, {this.loadShare}) {
    _events = eventsOf(raw, wikiShareEvents).listen((_) {
      unawaited(reload());
    });
    unawaited(reload());
  }

  final JsonRpc call;
  final Future<WikiShareView> Function()? loadShare;
  WikiShareView? _share;
  BranchChoice? _branch;
  Object? _shareError;
  WikiShareView? get share => _share;
  Object? get shareError => _shareError;
  BranchChoice? get branch => _branch;
  late final StreamSubscription<JsonObject> _events;
  Timer? _searchTimer;
  Object? _listRequest;
  Object? _searchRequest;
  bool _disposed = false;
  List<WikiPage> _pages = const [];
  List<WikiHit> _hits = const [];
  int? _pendingBatch;
  String _query = '';
  Object? _listError;
  Object? _searchError;

  List<WikiPage> get pages => _pages;
  List<WikiHit> get hits => _hits;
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

  JsonObject? get _branchParams {
    final serialized = _branch?.branchJson;
    return serialized == null ? null : jsonDecode(serialized) as JsonObject;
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
      final result = await call('wiki.list', {'branch': ?_branchParams});
      if (!identical(_listRequest, request)) return;
      _pages = List.unmodifiable(
        (result['pages'] as List).cast<JsonObject>().map(WikiPage.fromJson),
      );
      _pendingBatch = result['pending_batch'] as int?;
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
      final result = await call('wiki.search', {'query': query, 'limit': 30});
      if (!identical(_searchRequest, request)) return;
      _hits = List.unmodifiable(
        (result['hits'] as List).cast<JsonObject>().map(WikiHit.fromJson),
      );
    } catch (error) {
      if (!identical(_searchRequest, request)) return;
      _searchError = error;
    }
    _searchRequest = null;
    notifyListeners();
  }

  Future<String> show(
    String path, {
    JsonObject? branch,
    bool fromSearch = false,
  }) async {
    final result = await call('wiki.show', {
      'path': path,
      'hash_only': false,
      'branch': ?(fromSearch ? branch : _branchParams),
    });
    return result['content'] as String;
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
