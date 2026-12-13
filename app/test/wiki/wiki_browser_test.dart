import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/wiki/wiki_add_sheet.dart';
import 'package:krill_app/src/rust/api/wiki_share.dart';
import 'package:krill_app/wiki/wiki_browser.dart';
import 'package:krill_app/wiki/wiki_model.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_rpc.dart';

const _path = 'pages/profile.md';

void main() {
  late FakeRpc rpc;
  late int? pending;
  late int? reviewed;

  setUp(() {
    rpc = FakeRpc();
    pending = null;
    reviewed = null;
    rpc.reply('wiki.list', (_) {
      return {
        'pages': [
          {'path': _path, 'title': 'Profile', 'summary': 'Owner'},
        ],
        'pending_batch': pending,
      };
    });
    rpc.reply(
      'wiki.search',
      (_) => {
        'hits': [
          {'path': _path, 'title': 'Profile', 'snippet': 'Matching excerpt'},
        ],
      },
    );
    rpc.reply('wiki.add', (_) => {'id': 'raw:1', 'path': 'raw/memo'});
  });
  tearDown(() => rpc.events.close());

  List<JsonObject> callsTo(String method) => [
    for (final (name, params) in rpc.calls)
      if (name == method) params,
  ];

  Future<void> mount(WidgetTester tester, Widget body) async {
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        locale: const Locale('ko'),
        home: Scaffold(body: body),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> browse(WidgetTester tester) async {
    final model = WikiModel(rpc.call, rpc.events.stream);
    addTearDown(model.dispose);
    await mount(
      tester,
      WikiBrowser(model: model, onReviewBatch: (id) => reviewed = id),
    );
  }

  testWidgets('wiki_shows_branch_controls_instead_of_machines', (tester) async {
    await browse(tester);
    expect(find.text('공용'), findsOneWidget);
    expect(find.text('이 서버'), findsOneWidget);
    expect(find.text('다른 서버'), findsOneWidget);
    expect(find.byType(ChoiceChip), findsNothing);
  });

  testWidgets('host_branch_stays_on_current_daemon_and_scopes_detail', (
    tester,
  ) async {
    final model = WikiModel(
      rpc.call,
      rpc.events.stream,
      loadShare: () async => const WikiShareView(
        enabled: true,
        banner: BannerState.none(),
        curatorName: 'Laptop',
        syncMinutes: 3,
        branches: [
          BranchChoice(
            id: 'ours',
            name: 'Desktop',
            local: true,
            branchJson: '{"kind":"host","name":"Desktop"}',
          ),
          BranchChoice(
            id: 'theirs',
            name: 'Laptop',
            local: false,
            branchJson: '{"kind":"host","name":"Laptop"}',
            offlineDays: 2,
          ),
        ],
      ),
    );
    addTearDown(model.dispose);
    rpc.reply('wiki.show', (_) => {'content': 'Laptop copy'});
    await mount(tester, WikiBrowser(model: model, onReviewBatch: (_) {}));
    expect(find.text('정리 담당 Laptop · 3분 전 동기화'), findsOneWidget);
    await tester.tap(find.text('다른 서버'));
    await tester.pumpAndSettle();
    expect(find.text('2일째 연결 안 됨'), findsOneWidget);
    await tester.tap(find.text('Laptop'));
    await tester.pumpAndSettle();
    const branch = {'kind': 'host', 'name': 'Laptop'};
    expect(callsTo('wiki.list').last, {'branch': branch});
    await tester.tap(find.text('Profile'));
    await tester.pumpAndSettle();
    expect(callsTo('wiki.show').single, {
      'path': _path,
      'hash_only': false,
      'branch': branch,
    });
  });

  testWidgets('search_debounces_250ms', (tester) async {
    await browse(tester);
    final search = find.byType(TextField);
    await tester.enterText(search, 'pro');
    await tester.pump(const Duration(milliseconds: 200));
    await tester.enterText(search, 'profile');
    await tester.pump(const Duration(milliseconds: 249));
    expect(callsTo('wiki.search'), isEmpty);
    await tester.pump(const Duration(milliseconds: 1));
    expect(callsTo('wiki.search'), [
      {'query': 'profile', 'limit': 30},
    ]);
    expect(find.text('Matching excerpt'), findsOneWidget);
  });

  testWidgets('empty_query_shows_list', (tester) async {
    await browse(tester);
    expect(find.text('Owner'), findsOneWidget);
    await tester.enterText(find.byType(TextField), 'profile');
    await tester.pump(const Duration(milliseconds: 250));
    expect(find.text('Matching excerpt'), findsOneWidget);
    await tester.enterText(find.byType(TextField), '  ');
    await tester.pump(const Duration(milliseconds: 250));
    expect(find.text('Matching excerpt'), findsNothing);
    expect(find.text('Owner'), findsOneWidget);
    expect(callsTo('wiki.search'), hasLength(1));
  });

  testWidgets('pending_banner_opens_review', (tester) async {
    pending = 42;
    await browse(tester);
    expect(find.text('대기 묶음 1개가 승인을 기다려요'), findsOneWidget);
    await tester.tap(find.text('검토하기'));
    expect(reviewed, 42);
  });

  testWidgets('front_matter_collapsed', (tester) async {
    const front = 'title = "Profile"';
    const body = '# Plain **Markdown**\n';
    rpc.reply('wiki.show', (params) {
      expect(params, {'path': _path, 'hash_only': false});
      return {
        'path': _path,
        'content': '+++\r\n$front\r\n+++\r\n$body',
        'hash': 'a',
      };
    });
    await browse(tester);
    await tester.tap(find.text('Profile'));
    await tester.pumpAndSettle();
    expect(find.text(front, findRichText: true), findsNothing);
    expect(find.text('앞머리'), findsOneWidget);
    final text = tester.widget<SelectableText>(
      find.byWidgetPredicate(
        (widget) => widget is SelectableText && widget.data == body,
      ),
    );
    expect(text.style?.fontFamily, 'JetBrains Mono');
    expect(find.text('Owner'), findsNothing);
    await tester.tap(find.text('앞머리'));
    await tester.pumpAndSettle();
    expect(
      find.byWidgetPredicate(
        (widget) =>
            widget is SelectableText && widget.data?.contains(front) == true,
      ),
      findsOneWidget,
    );
    await tester.tap(find.byTooltip('뒤로'));
    await tester.pumpAndSettle();
    expect(find.text('Owner'), findsOneWidget);
  });

  Future<void> openAdd(WidgetTester tester) async {
    await mount(
      tester,
      Builder(
        builder: (context) => TextButton(
          onPressed: () => unawaited(showWikiAddSheet(context, call: rpc.call)),
          child: const Text('open'),
        ),
      ),
    );
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
  }

  testWidgets('add_memo_sends_text_kind', (tester) async {
    await openAdd(tester);
    await tester.enterText(find.widgetWithText(TextField, '이름'), 'Meeting');
    await tester.enterText(find.widgetWithText(TextField, '메모 내용'), 'Note');
    await tester.pump();
    await tester.tap(find.text('넣기'));
    await tester.pumpAndSettle();
    expect(callsTo('wiki.add').single, {
      'key': {
        'caller': {'terminal': 0},
        'request_id': isNotEmpty,
      },
      'kind': 'text',
      'name': 'Meeting',
      'text': 'Note',
    });
    expect(find.text('넣었어요. 정리 담당이 다음 정리 때 반영해요.'), findsOneWidget);
  });

  testWidgets('add_link_sends_url_kind', (tester) async {
    await openAdd(tester);
    await tester.tap(find.text('링크'));
    await tester.pumpAndSettle();
    await tester.enterText(find.widgetWithText(TextField, '이름'), 'Docs');
    await tester.enterText(
      find.widgetWithText(TextField, '링크 주소'),
      'https://example.com',
    );
    await tester.pump();
    await tester.tap(find.text('넣기'));
    await tester.pumpAndSettle();
    expect(callsTo('wiki.add').single, {
      'key': {
        'caller': {'terminal': 0},
        'request_id': isNotEmpty,
      },
      'kind': 'url',
      'name': 'Docs',
      'url': 'https://example.com',
    });
  });

  testWidgets('wiki_event_reloads_list', (tester) async {
    await browse(tester);
    pending = 42;
    rpc.events.add({'type': 'wiki', 'kind': 'batch_ready', 'batch': 42});
    await tester.pumpAndSettle();
    expect(callsTo('wiki.list'), hasLength(2));
    expect(find.text('검토하기'), findsOneWidget);
    pending = null;
    rpc.events.add({'type': 'wiki', 'kind': 'applied', 'batch': 42});
    await tester.pumpAndSettle();
    expect(callsTo('wiki.list'), hasLength(3));
    expect(callsTo('wiki.list'), everyElement(isEmpty));
    expect(find.text('검토하기'), findsNothing);
  });

  testWidgets('dispose_cancels_timer_and_events', (tester) async {
    final model = WikiModel(rpc.call, rpc.events.stream);
    await tester.pump();
    expect(rpc.events.hasListener, isTrue);
    model.search('profile');
    model.dispose();
    expect(rpc.events.hasListener, isFalse);
    rpc.events.add({'type': 'wiki', 'kind': 'rejected', 'batch': 42});
    await tester.pump(const Duration(milliseconds: 250));
    expect(callsTo('wiki.search'), isEmpty);
    expect(callsTo('wiki.list'), hasLength(1));
  });
}
