import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/src/rust/api/watch/event.dart';
import 'package:krill_app/src/rust/api/wiki.dart';
import 'package:krill_app/src/rust/api/wiki/views.dart';
import 'package:krill_app/wiki/wiki_add_sheet.dart';
import 'package:krill_app/wiki/wiki_browser.dart';
import 'package:krill_app/wiki/wiki_model.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_inbox.dart';

const _path = 'pages/profile.md';

void main() {
  late FakeInbox inbox;
  late int? pending;
  late int? reviewed;

  setUp(() {
    inbox = FakeInbox();
    pending = null;
    reviewed = null;
    inbox.session
      ..reply<WikiListView>(
        #wikiList,
        (_) => WikiListView(
          pages: const [
            WikiPageView(path: _path, title: 'Profile', summary: 'Owner'),
          ],
          pendingBatch: pending,
        ),
      )
      ..reply<List<WikiHitView>>(
        #wikiSearch,
        (_) => const [
          WikiHitView(
            path: _path,
            title: 'Profile',
            snippet: 'Matching excerpt',
          ),
        ],
      )
      ..reply<void>(#wikiAdd, (_) => null);
  });
  tearDown(() => inbox.dispose());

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
    final model = WikiModel(inbox.rpc, inbox.events.stream);
    addTearDown(model.dispose);
    await mount(
      tester,
      WikiBrowser(model: model, onReviewBatch: (id) => reviewed = id),
    );
  }

  testWidgets('search_debounces_250ms', (tester) async {
    await browse(tester);
    final search = find.byType(TextField);
    await tester.enterText(search, 'pro');
    await tester.pump(const Duration(milliseconds: 200));
    await tester.enterText(search, 'profile');
    await tester.pump(const Duration(milliseconds: 249));
    expect(inbox.calls(#wikiSearch), isEmpty);
    await tester.pump(const Duration(milliseconds: 1));
    expect(inbox.calls(#wikiSearch), [
      {#query: 'profile', #limit: 30},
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
    expect(inbox.calls(#wikiSearch), hasLength(1));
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
    inbox.session.reply<WikiShowView>(#wikiShow, (call) {
      expect(call.namedArguments, {#path: _path, #hashOnly: false});
      return const WikiShowView(content: '+++\r\n$front\r\n+++\r\n$body');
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

  testWidgets('page_without_content_reads_as_empty', (tester) async {
    inbox.session.reply<WikiShowView>(#wikiShow, (_) => const WikiShowView());
    await browse(tester);
    await tester.tap(find.text('Profile'));
    await tester.pumpAndSettle();
    expect(find.text('Owner'), findsNothing);
    expect(find.byTooltip('뒤로'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.tap(find.byTooltip('뒤로'));
    await tester.pumpAndSettle();
    expect(find.text('Owner'), findsOneWidget);
  });

  Future<void> openAdd(WidgetTester tester) async {
    await mount(
      tester,
      Builder(
        builder: (context) => TextButton(
          onPressed: () => unawaited(showWikiAddSheet(context, rpc: inbox.rpc)),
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
    final add = inbox.calls(#wikiAdd).single;
    expect(add[#requestId], isNotEmpty);
    expect(
      add[#input],
      isA<WikiAddInput_Text>()
          .having((input) => input.name, 'name', 'Meeting')
          .having((input) => input.text, 'text', 'Note'),
    );
    expect(find.text('넣었어요. 오늘 정리 때 반영돼요'), findsOneWidget);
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
    final add = inbox.calls(#wikiAdd).single;
    expect(add[#requestId], isNotEmpty);
    expect(
      add[#input],
      isA<WikiAddInput_Url>()
          .having((input) => input.name, 'name', 'Docs')
          .having((input) => input.url, 'url', 'https://example.com'),
    );
  });

  testWidgets('wiki_event_reloads_list', (tester) async {
    await browse(tester);
    pending = 42;
    inbox.events.add(const WatchEvent.wiki(batch: 42));
    await tester.pumpAndSettle();
    expect(inbox.calls(#wikiList), hasLength(2));
    expect(find.text('검토하기'), findsOneWidget);
    pending = null;
    inbox.events.add(const WatchEvent.wiki(batch: 42));
    await tester.pumpAndSettle();
    expect(inbox.calls(#wikiList), hasLength(3));
    expect(inbox.calls(#wikiList), everyElement(isEmpty));
    expect(find.text('검토하기'), findsNothing);
  });

  testWidgets('dispose_cancels_timer_and_events', (tester) async {
    final model = WikiModel(inbox.rpc, inbox.events.stream);
    await tester.pump();
    expect(inbox.events.hasListener, isTrue);
    model.search('profile');
    model.dispose();
    expect(inbox.events.hasListener, isFalse);
    inbox.events.add(const WatchEvent.wiki(batch: 42));
    await tester.pump(const Duration(milliseconds: 250));
    expect(inbox.calls(#wikiSearch), isEmpty);
    expect(inbox.calls(#wikiList), hasLength(1));
  });
}
