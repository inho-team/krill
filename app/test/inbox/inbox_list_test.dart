import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/inbox/inbox_detail.dart';
import 'package:krill_app/inbox/inbox_list.dart';
import 'package:krill_app/inbox/inbox_model.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/inbox/views.dart';
import 'package:krill_app/src/rust/api/watch/event.dart';
import 'package:krill_app/widgets/status_mark.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_inbox.dart';

Widget _app(Widget body) => MaterialApp(
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: Scaffold(body: body),
);

void main() {
  late FakeInbox inbox;

  setUp(() => inbox = FakeInbox());
  tearDown(() => inbox.dispose());

  testWidgets('review_kinds_show_needs_you_mark', (tester) async {
    inbox.session.reply<InboxListView>(
      #inboxList,
      (_) => inboxList([
        inboxItem(1, kind: 'wiki_batch'),
        inboxItem(2, kind: 'bot_memory'),
        inboxItem(3, kind: 'decision'),
        inboxItem(4, kind: 'bot_memory_broken'),
        inboxItem(5, kind: 'decision', doneAt: 6),
      ]),
    );
    final model = InboxModel(inbox.rpc, inbox.events.stream);
    addTearDown(model.dispose);
    await model.reload();
    await tester.pumpWidget(_app(InboxList(model: model, onOpen: (_) {})));
    final marks = tester.widgetList<StatusMark>(find.byType(StatusMark));
    expect(marks.map((mark) => mark.status), [
      AgentStatus.idle,
      AgentStatus.idle,
      AgentStatus.blocked,
      AgentStatus.blocked,
      AgentStatus.blocked,
    ]);
  });

  testWidgets('show_done_reloads_with_include_done', (tester) async {
    inbox.session.reply<InboxListView>(
      #inboxList,
      (call) => inboxList([
        if (call.namedArguments[#includeDone] == true) inboxItem(1, doneAt: 2),
      ]),
    );
    final model = InboxModel(inbox.rpc, inbox.events.stream);
    addTearDown(model.dispose);
    await model.reload();
    await tester.pumpWidget(_app(InboxList(model: model, onOpen: (_) {})));
    expect(find.text('No open items'), findsOneWidget);
    await tester.tap(find.text('Show completed'));
    await tester.pumpAndSettle();
    expect(inbox.calls(#inboxList), [
      {#includeDone: false},
      {#includeDone: true},
    ]);
    expect(find.text('Item 1'), findsOneWidget);
  });

  testWidgets('done_calls_inbox_done_with_key', (tester) async {
    var current = inboxItem(1);
    inbox.session.reply<InboxItemView>(#inboxShow, (_) => current);
    var attempt = 0;
    inbox.session.reply<InboxItemView>(#inboxDone, (_) {
      if (++attempt == 1) return const RpcFailure(-32004, 'unavailable');
      current = inboxItem(1, doneAt: 2);
      return current;
    });
    await tester.pumpWidget(
      _app(
        InboxDetail(item: current, rpc: inbox.rpc, events: inbox.events.stream),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Done'));
    await tester.pumpAndSettle();
    final calls = inbox.calls(#inboxDone);
    expect(calls.length, 2);
    expect(calls.first[#id], 1);
    expect(calls.first[#requestId], isNotEmpty);
    expect(calls.last, calls.first);
    expect(find.byType(FilledButton), findsNothing);
  });

  testWidgets('pending_wiki_batch_has_no_done_button', (tester) async {
    final item = inboxItem(1, kind: 'wiki_batch');
    inbox.session.reply<InboxItemView>(#inboxShow, (_) => item);
    await tester.pumpWidget(
      _app(
        InboxDetail(item: item, rpc: inbox.rpc, events: inbox.events.stream),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Item 1'), findsOneWidget);
    expect(find.text('Done'), findsNothing);
  });

  testWidgets('inbox_event_refreshes_open_detail', (tester) async {
    var current = inboxItem(1);
    inbox.session.reply<InboxItemView>(#inboxShow, (_) => current);
    await tester.pumpWidget(
      _app(
        InboxDetail(item: current, rpc: inbox.rpc, events: inbox.events.stream),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.widgetWithText(FilledButton, 'Done'), findsOneWidget);
    current = inboxItem(1, body: 'Updated body', doneAt: 2);
    inbox.events.add(const WatchEvent.inbox(id: 1));
    await tester.pumpAndSettle();
    expect(find.text('Updated body'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Done'), findsNothing);
  });

  test('dispose_cancels_subscription', () async {
    inbox.session.reply<InboxListView>(#inboxList, (_) => inboxList([]));
    final model = InboxModel(inbox.rpc, inbox.events.stream);
    expect(inbox.events.hasListener, isTrue);
    model.dispose();
    expect(inbox.events.hasListener, isFalse);
    inbox.session.calls.clear();
    inbox.events.add(const WatchEvent.inbox(id: 1));
    await Future<void>.delayed(Duration.zero);
    expect(inbox.session.calls, isEmpty);
  });
}
