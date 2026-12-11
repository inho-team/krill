import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/inbox/inbox_detail.dart';
import 'package:krill_app/inbox/inbox_model.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_rpc.dart';

JsonObject _proposal(int id, {String op = 'add'}) => {
  'id': id,
  'bot_id': 1,
  'section': 'pref',
  'op': op,
  if (op == 'replace') ...{'index': 1, 'target_text': 'Old preference'},
  'text': 'New preference $id',
  'status': 'pending',
  'created_at': 1,
};

void main() {
  late FakeRpc rpc;
  late List<JsonObject> proposals;
  late String? broken;

  setUp(() {
    rpc = FakeRpc();
    proposals = [_proposal(1), _proposal(2), _proposal(3)];
    broken = null;
    rpc.reply(
      'bots.bot_list',
      (_) => {
        'bots': [
          {'id': 1, 'name': 'web', 'archived_at': null},
          {'id': 2, 'name': 'ops', 'archived_at': null},
          {'id': 3, 'name': 'archived', 'archived_at': 1},
        ],
      },
    );
    rpc.reply(
      'bots.memory_show',
      (params) => {
        'bot': params['bot'],
        'text': '',
        'pending': params['bot'] == 'web' ? proposals : [],
        if (params['bot'] == 'web' && broken != null) 'broken': broken,
      },
    );
  });
  tearDown(() => rpc.events.close());

  Future<void> open(WidgetTester tester, {String? brokenBot}) async {
    final item = <String, dynamic>{
      'id': 1,
      'kind': brokenBot == null ? 'bot_memory' : 'bot_memory_broken',
      'title': 'Memory proposals',
      'body': '',
      'created_at': 1,
      'bot': ?brokenBot,
    };
    rpc.reply('bots.inbox_show', (_) => {'item': item});
    await tester.binding.setSurfaceSize(const Size(380, 1000));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        locale: const Locale('ko'),
        home: Scaffold(
          body: InboxDetail(
            item: InboxItem.fromJson(item),
            call: rpc.call,
            raw: rpc.events.stream,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  List<JsonObject> callsTo(String method) => [
    for (final (name, params) in rpc.calls)
      if (name == method) params,
  ];

  Future<void> tap(WidgetTester tester, Finder finder) async {
    await tester.tap(finder);
    await tester.pumpAndSettle();
  }

  testWidgets('only_picked_proposals_are_sent', (tester) async {
    var attempts = 0;
    rpc.reply('bots.memory_decide', (_) {
      if (++attempts == 1) return const RpcFailure(-32004, 'unavailable');
      return {
        'proposals': [
          {...proposals[0], 'status': 'approved'},
          {...proposals[2], 'status': 'rejected'},
        ],
      };
    });
    await open(tester);
    expect(
      tester
          .widget<FilledButton>(find.widgetWithText(FilledButton, '결정 보내기(0건)'))
          .onPressed,
      isNull,
    );
    await tap(tester, find.text('승인').first);
    await tap(tester, find.text('거절').last);
    await tap(tester, find.text('결정 보내기(2건)'));
    final calls = callsTo('bots.memory_decide');
    expect(calls, hasLength(2));
    expect(calls.first, {
      'key': {
        'caller': {'terminal': 0},
        'request_id': isNotEmpty,
      },
      'decisions': [
        [1, 'approve'],
        [3, 'reject'],
      ],
    });
    expect(calls.last, calls.first);
    expect(find.text('New preference 2'), findsOneWidget);
    expect(find.text('승인'), findsOneWidget);
  });

  testWidgets('approve_all_selects_without_sending', (tester) async {
    await open(tester);
    await tap(tester, find.text('모두 승인'));
    expect(find.text('결정 보내기(3건)'), findsOneWidget);
    expect(callsTo('bots.memory_decide'), isEmpty);
  });

  testWidgets('broken_bot_disables_choices', (tester) async {
    broken = '업무 프로세스 제목이 없어요';
    await open(tester);
    expect(find.text('MEMORY.md 형식이 깨져 승인할 수 없어요: $broken'), findsOneWidget);
    await tap(tester, find.text('승인').first);
    await tap(tester, find.text('거절').first);
    await tap(tester, find.text('모두 승인'));
    expect(find.text('결정 보내기(0건)'), findsOneWidget);
    expect(callsTo('bots.memory_decide'), isEmpty);
  });

  testWidgets('conflict_reason_shown', (tester) async {
    rpc.reply('bots.memory_decide', (_) {
      final conflict = {
        ...proposals.removeAt(0),
        'status': 'conflict',
        'reason': '원래 줄이 바뀌었어요',
      };
      rpc.events.add({'type': 'inbox', 'id': 1});
      return {
        'proposals': [conflict],
      };
    });
    await open(tester);
    await tap(tester, find.text('승인').first);
    await tap(tester, find.text('결정 보내기(1건)'));
    expect(find.text('원래 줄이 바뀌었어요'), findsOneWidget);
    expect(callsTo('bots.bot_list'), hasLength(2));
  });

  testWidgets('queries_each_active_bot_once', (tester) async {
    await open(tester);
    expect(callsTo('bots.bot_list'), [
      {'include_archived': false},
    ]);
    expect(callsTo('bots.memory_show').map((params) => params['bot']), [
      'web',
      'ops',
    ]);
    expect(find.text('봇 web'), findsOneWidget);
    expect(find.text('봇 ops'), findsNothing);
  });

  testWidgets('replace_shows_old_and_new_text', (tester) async {
    proposals = [_proposal(1, op: 'replace')];
    await open(tester);
    final oldLine = tester.widget<Text>(find.text('Old preference'));
    expect(oldLine.style?.decoration, TextDecoration.lineThrough);
    expect(find.text('New preference 1'), findsOneWidget);
  });

  testWidgets('broken_detail_only_reads_its_bot', (tester) async {
    broken = '업무 프로세스 제목이 없어요';
    await open(tester, brokenBot: 'web');
    expect(callsTo('bots.memory_show').map((params) => params['bot']), ['web']);
    expect(find.text('MEMORY.md 형식이 깨져 승인할 수 없어요: $broken'), findsOneWidget);
    expect(find.text('승인'), findsNothing);
  });
}
