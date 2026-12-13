import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';

import '../model/action_key.dart';
import '../model/event_filter.dart';
import '../model/protocol.dart';
import '../src/rust/api/wiki_share.dart';

class InboxItem {
  const InboxItem({
    required this.id,
    required this.kind,
    required this.title,
    required this.body,
    required this.createdAt,
    this.ticketId,
    this.jobId,
    this.agendaId,
    this.messageId,
    this.bot,
    this.doneAt,
    this.wikiBatch,
    this.wikiEditId,
    this.decisionId,
  });

  final int id;
  final String kind;
  final String title;
  final String body;
  final int? ticketId;
  final int? jobId;
  final int? agendaId;
  final int? messageId;
  final String? bot;
  final int createdAt;
  final int? doneAt;
  final int? wikiBatch;
  final String? wikiEditId;
  final int? decisionId;

  bool get needsReview =>
      doneAt == null &&
      (kind == 'wiki_batch' ||
          kind == 'bot_memory' ||
          kind == 'decision' ||
          wikiEditId != null);

  static InboxItem fromJson(JsonObject json) => InboxItem(
    id: json['id'] as int,
    kind: json['kind'] as String,
    title: json['title'] as String,
    body: json['body'] as String,
    ticketId: json['ticket_id'] as int?,
    jobId: json['job_id'] as int?,
    agendaId: json['agenda_id'] as int?,
    messageId: json['message_id'] as int?,
    bot: json['bot'] as String?,
    createdAt: json['created_at'] as int,
    doneAt: json['done_at'] as int?,
    wikiBatch: json['wiki_batch'] as int?,
    wikiEditId: json['wiki_edit_id'] as String?,
    decisionId: json['decision_id'] as int?,
  );

  Future<void> resolveWikiEdit(JsonRpc call, {required bool revert}) async {
    final id = wikiEditId;
    if (id == null) return;
    final payload = editResolution(id: id, revert: revert);
    await call('wiki.edit_resolve', jsonDecode(payload) as JsonObject);
  }

  Future<InboxItem> markDone(JsonRpc call) async {
    final result = await callOnce(
      call,
      'bots.inbox_done',
      (key) => {'key': key.wireKey(), 'id': id},
    );
    return fromJson(result['item'] as JsonObject);
  }
}

/// Owns the list subscription. Call [reload] when the Inbox first opens.
class InboxModel extends ChangeNotifier {
  InboxModel(this._call, Stream<JsonObject> raw) {
    _events = eventsOf(raw, const {'inbox'}).listen((_) {
      unawaited(reload());
    });
  }

  final JsonRpc _call;
  late final StreamSubscription<JsonObject> _events;
  List<InboxItem> _items = const [];
  Object? _request;
  Object? _error;
  bool _disposed = false;
  bool showDone = false;

  List<InboxItem> get items => _items;
  Object? get error => _error;
  bool get loading => _request != null;

  Future<void> reload() async {
    if (_disposed) return;
    final request = Object();
    _request = request;
    _error = null;
    notifyListeners();

    try {
      final result = await _call('bots.inbox_list', {'include_done': showDone});
      if (!identical(_request, request)) return;
      final items =
          (result['items'] as List)
              .cast<JsonObject>()
              .map(InboxItem.fromJson)
              .toList()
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

  Future<void> done(InboxItem item) async {
    if (_disposed) return;
    final completed = await item.markDone(_call);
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
