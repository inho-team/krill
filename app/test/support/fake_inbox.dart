import 'dart:async';
import 'dart:typed_data';

import 'package:krill_app/src/rust/api/inbox/views.dart';
import 'package:krill_app/src/rust/api/session.dart';
import 'package:krill_app/src/rust/api/watch/event.dart';
import 'package:krill_app/src/rust/api/wiki/views.dart';

import 'fake_session.dart';

InboxItemView inboxItem(
  int id, {
  String kind = 'notify',
  String? title,
  String body = 'Message body',
  int? doneAt,
  int? wikiBatch,
  String? wikiEditId,
  int? decisionId,
  String? bot,
  int? ticketId,
}) => InboxItemView(
  id: id,
  kind: kind,
  title: title ?? 'Item $id',
  body: body,
  createdAt: id,
  doneAt: doneAt,
  wikiBatch: wikiBatch ?? (kind == 'wiki_batch' ? 42 : null),
  wikiEditId: wikiEditId,
  decisionId: decisionId,
  bot: bot,
  ticketId: ticketId,
);

InboxListView inboxList(Iterable<InboxItemView> items) =>
    InboxListView(items: List.of(items));

ProposalView proposalView(
  int id, {
  String section = 'pref',
  String op = 'add',
  String? status = 'pending',
  String? targetText,
  String? text = 'Be brief',
  String? reason,
}) => ProposalView(
  id: id,
  section: section,
  op: op,
  status: status,
  targetText: targetText,
  text: text,
  reason: reason,
);

DecisionOptionView optionView(String key, String label, {String? tradeoff}) =>
    DecisionOptionView(key: key, label: label, tradeoff: tradeoff);

DecisionItemView decisionItem(
  String question, {
  String? context,
  List<DecisionOptionView> options = const [],
  String? recommended,
}) => DecisionItemView(
  question: question,
  context: context,
  options: options,
  recommended: recommended,
);

DecisionView decisionView({
  String title = 'Choose a policy',
  String? status = 'open',
  int? version = 1,
  int? inboxId = 7,
  List<DecisionItemView> items = const [],
  List<DecisionAnswerView> answers = const [],
}) => DecisionView(
  title: title,
  status: status,
  version: version,
  inboxId: inboxId,
  items: items,
  answers: answers,
);

WikiChangeView wikiChange(
  String path, {
  String op = 'update',
  String? decision = 'pending',
  String reason = 'New fact',
  String diff = '@@ -1 +1 @@\n-old\n+new\n',
}) => WikiChangeView(
  path: path,
  op: op,
  decision: decision,
  reason: reason,
  diff: diff,
);

WikiBatchView wikiBatch({
  String status = 'pending',
  List<WikiChangeView> changes = const [],
  List<WikiDismissedView> dismiss = const [],
}) => WikiBatchView(status: status, changes: changes, dismiss: dismiss);

/// A scripted Inbox daemon: a [FakeSession] plus the typed event stream.
///
/// Tests register typed replies on [session] and read the named arguments of
/// the calls the screen made with [calls].
class FakeInbox {
  final session = FakeSession();
  final events = StreamController<WatchEvent>.broadcast();

  Future<T> rpc<T>(Future<T> Function(Session session) body) => body(session);

  /// Named arguments of every call to [member], oldest first.
  List<Map<Symbol, dynamic>> calls(Symbol member) => [
    for (final call in session.calls)
      if (call.memberName == member) call.namedArguments,
  ];

  Future<void> dispose() => events.close();
}

/// A list of unsigned numbers the way the bridge passes them.
Uint32List numbers(Iterable<int> values) =>
    Uint32List.fromList(values.toList());
