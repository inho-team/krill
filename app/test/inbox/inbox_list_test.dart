import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/inbox/inbox_detail.dart';
import 'package:krill_app/inbox/inbox_list.dart';
import 'package:krill_app/inbox/inbox_model.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/widgets/status_mark.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_rpc.dart';

JsonObject _item(
  int id, {
  String kind = 'notify',
  String body = 'Message body',
  int? doneAt,
}) => {
  'id': id,
  'kind': kind,
  'title': 'Item $id',
  'body': body,
  'created_at': id,
  'done_at': doneAt,
  if (kind == 'wiki_batch') 'wiki_batch': 42,
};

Widget _app(Widget body) => MaterialApp(
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: Scaffold(body: body),
);

void main() {
  late FakeRpc rpc;

  setUp(() => rpc = FakeRpc());
  tearDown(() => rpc.events.close());

  testWidgets('review_kinds_show_needs_you_mark', (tester) async {
    rpc.reply(
      'bots.inbox_list',
      (_) => {
        'items': [
          _item(1, kind: 'wiki_batch'),
          _item(2, kind: 'bot_memory'),
          _item(3, kind: 'decision'),
          _item(4, kind: 'bot_memory_broken'),
          _item(5, kind: 'decision', doneAt: 6),
        ],
      },
    );
    final model = InboxModel(rpc.call, rpc.events.stream);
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
    rpc.reply(
      'bots.inbox_list',
      (params) => {
        'items': [if (params['include_done'] == true) _item(1, doneAt: 2)],
      },
    );
    final model = InboxModel(rpc.call, rpc.events.stream);
    addTearDown(model.dispose);
    await model.reload();
    await tester.pumpWidget(_app(InboxList(model: model, onOpen: (_) {})));
    expect(find.text('No open items'), findsOneWidget);
    await tester.tap(find.text('Show completed'));
    await tester.pumpAndSettle();
    expect(rpc.calls.map((call) => call.$1), [
      'bots.inbox_list',
      'bots.inbox_list',
    ]);
    expect(rpc.calls.map((call) => call.$2), [
      {'include_done': false},
      {'include_done': true},
    ]);
    expect(find.text('Item 1'), findsOneWidget);
  });

  testWidgets('done_calls_inbox_done_with_key', (tester) async {
    var current = _item(1);
    rpc.reply('bots.inbox_show', (_) => {'item': current});
    var attempt = 0;
    rpc.reply('bots.inbox_done', (_) {
      if (++attempt == 1) return const RpcFailure(-32004, 'unavailable');
      current = _item(1, doneAt: 2);
      return {'item': current};
    });
    await tester.pumpWidget(
      _app(
        InboxDetail(
          item: InboxItem.fromJson(current),
          call: rpc.call,
          raw: rpc.events.stream,
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Done'));
    await tester.pumpAndSettle();
    final calls = rpc.calls.where((call) => call.$1 == 'bots.inbox_done');
    expect(calls.length, 2);
    final params = calls.first.$2;
    expect(params['id'], 1);
    expect(params['key'], {
      'caller': {'terminal': 0},
      'request_id': isNotEmpty,
    });
    expect(calls.last.$2, params);
    expect(find.byType(FilledButton), findsNothing);
  });

  testWidgets('pending_wiki_batch_has_no_done_button', (tester) async {
    final item = _item(1, kind: 'wiki_batch');
    rpc.reply('bots.inbox_show', (_) => {'item': item});
    await tester.pumpWidget(
      _app(
        InboxDetail(
          item: InboxItem.fromJson(item),
          call: rpc.call,
          raw: rpc.events.stream,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Item 1'), findsOneWidget);
    expect(find.text('Done'), findsNothing);
  });

  testWidgets('inbox_event_refreshes_open_detail', (tester) async {
    var current = _item(1);
    rpc.reply('bots.inbox_show', (_) => {'item': current});
    await tester.pumpWidget(
      _app(
        InboxDetail(
          item: InboxItem.fromJson(current),
          call: rpc.call,
          raw: rpc.events.stream,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.widgetWithText(FilledButton, 'Done'), findsOneWidget);
    current = _item(1, body: 'Updated body', doneAt: 2);
    rpc.events.add({'type': 'inbox', 'id': 1});
    await tester.pumpAndSettle();
    expect(find.text('Updated body'), findsOneWidget);
    expect(find.widgetWithText(FilledButton, 'Done'), findsNothing);
  });

  test('dispose_cancels_subscription', () async {
    rpc.reply('bots.inbox_list', (_) => {'items': []});
    final model = InboxModel(rpc.call, rpc.events.stream);
    expect(rpc.events.hasListener, isTrue);
    model.dispose();
    expect(rpc.events.hasListener, isFalse);
    rpc.calls.clear();
    rpc.events.add({'type': 'inbox', 'id': 1});
    await Future<void>.delayed(Duration.zero);
    expect(rpc.calls, isEmpty);
  });
}
