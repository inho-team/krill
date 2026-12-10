import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../model/protocol.dart';
import '../protocol.dart';

class SearchQuery {
  const SearchQuery(
    this.text, {
    this.regex = false,
    this.caseSensitive = false,
    this.word = false,
    this.include = const [],
    this.exclude = const [],
  });
  final String text;
  final bool regex, caseSensitive, word;
  final List<String> include, exclude;
}

class SearchHit {
  const SearchHit(
    this.path,
    this.line,
    this.character,
    this.endCharacter,
    this.preview,
  );
  factory SearchHit.fromJson(JsonObject json) => SearchHit(
    json['path'] as String,
    json['line'] as int,
    json['character'] as int,
    json['end_character'] as int,
    json['preview'] as String,
  );
  final String path, preview;
  final int line, character, endCharacter;
}

typedef _Batch = ({List<SearchHit> hits, bool done, bool truncated});

class SearchModel extends ChangeNotifier {
  SearchModel({
    required this.root,
    required this.call,
    required this.newKey,
    required Stream<JsonObject> events,
  }) {
    _events = events.listen(_accept);
  }
  final String root;
  final JsonRpc call;
  final EditKey Function() newKey;
  late final StreamSubscription<JsonObject> _events;
  static const limit = 10000;

  final byFile = <String, List<SearchHit>>{};
  final _early = <int, List<_Batch>>{};
  int count = 0;
  bool running = false, truncated = false;
  String? error;
  SearchQuery? lastQuery;
  Timer? _typing;
  int? _id;
  int? _starting;
  int _generation = 0, _earlyCount = 0;
  bool _disposed = false;

  void update(SearchQuery query) {
    _cancel();
    count = 0;
    byFile.clear();
    error = null;
    truncated = false;
    lastQuery = null;
    notifyListeners();
    if (query.text.isEmpty) return;
    final generation = _generation;
    _typing = Timer(
      const Duration(milliseconds: 300),
      () => unawaited(_start(query, generation)),
    );
  }

  Future<void> _start(SearchQuery query, int generation) async {
    if (_disposed || generation != _generation) return;
    running = true;
    lastQuery = query;
    _starting = generation;
    notifyListeners();
    try {
      final result = await call('search.text', {
        'key': newKey().toJson(),
        'root': root,
        'query': query.text,
        'regex': query.regex,
        'case': query.caseSensitive,
        'word': query.word,
        'include': query.include,
        'exclude': query.exclude,
      });
      final id = result['id'] as int;
      if (_disposed || generation != _generation) {
        unawaited(_sendCancel(id));
        return;
      }
      _starting = null;
      _id = id;
      final batches = _early[id] ?? const <_Batch>[];
      _early.clear();
      _earlyCount = 0;
      for (final batch in batches) {
        _merge(batch);
      }
      notifyListeners();
    } catch (failure) {
      if (_disposed || generation != _generation) return;
      _starting = null;
      _early.clear();
      _earlyCount = 0;
      running = false;
      error = EditorErrors.code(failure);
      notifyListeners();
    }
  }

  void _accept(JsonObject event) {
    if (event['type'] != 'search_hits' || !running || event['id'] is! int) {
      return;
    }
    final id = event['id'] as int;
    final done = event['done'] == true;
    final truncated = event['truncated'] == true;
    final rows = (event['hits'] as List).whereType<JsonObject>();
    if (_id == id) {
      final batch = (
        hits: rows.take(limit - count).map(SearchHit.fromJson).toList(),
        done: done,
        truncated: truncated,
      );
      _merge(batch);
      notifyListeners();
    } else if (_starting == _generation &&
        (_early.containsKey(id) || _early.length < 4)) {
      final hits = rows
          .take(limit - _earlyCount)
          .map(SearchHit.fromJson)
          .toList();
      if (hits.isNotEmpty || done || truncated) {
        _early.putIfAbsent(id, () => []).add((
          hits: hits,
          done: done,
          truncated: truncated,
        ));
        _earlyCount += hits.length;
      }
    }
  }

  void _merge(_Batch batch) {
    for (final hit in batch.hits) {
      byFile.putIfAbsent(hit.path, () => []).add(hit);
      count++;
    }
    truncated |= batch.truncated;
    if (batch.done) {
      running = false;
      _id = null;
    }
  }

  void cancel() {
    _cancel();
    notifyListeners();
  }

  void _cancel() {
    _generation++;
    _typing?.cancel();
    if (_id case final id?) unawaited(_sendCancel(id));
    _id = null;
    _starting = null;
    _early.clear();
    _earlyCount = 0;
    running = false;
  }

  Future<void> _sendCancel(int id) async {
    try {
      await call('search.cancel', {'id': id});
    } catch (_) {
      // An already finished or disconnected search has nothing left to cancel.
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _cancel();
    unawaited(_events.cancel());
    super.dispose();
  }
}
