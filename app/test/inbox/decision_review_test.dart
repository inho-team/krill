import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/inbox/decision_review.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/inbox.dart';
import 'package:krill_app/src/rust/api/inbox/views.dart';
import 'package:krill_app/src/rust/api/watch/event.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_inbox.dart';

final _items = [
  decisionItem(
    'First question?',
    context: 'Some background',
    options: [optionView('first', 'First choice', tradeoff: 'Faster')],
    recommended: 'first',
  ),
  decisionItem('Second question?'),
];

DecisionView _result({
  String status = 'open',
  int? version = 1,
  List<DecisionAnswerView> answers = const [],
  List<DecisionItemView>? items,
}) => decisionView(
  title: 'This decision',
  status: status,
  version: version,
  inboxId: 12,
  items: items ?? _items,
  answers: answers,
);

DecisionAnswerView _choice(int item, String key) =>
    DecisionAnswerView(item: item, choice: key);

DecisionAnswerView _text(int item, String text) =>
    DecisionAnswerView(item: item, text: text);

void main() {
  late FakeInbox inbox;
  late DecisionView result;

  List<Symbol> names() => [
    for (final call in inbox.session.calls) call.memberName,
  ];

  setUp(() {
    inbox = FakeInbox();
    result = _result();
    inbox.session.reply<DecisionView>(#decisionShow, (_) => result);
  });
  tearDown(() => inbox.dispose());

  Future<void> open(
    WidgetTester tester, {
    Size size = const Size(390, 844),
  }) async {
    await tester.binding.setSurfaceSize(size);
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: DecisionReview(
            decision: 7,
            rpc: inbox.rpc,
            events: inbox.events.stream,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(names().first, #decisionShow);
    expect(inbox.calls(#decisionShow).first, {#id: 7});
  }

  Future<void> tap(WidgetTester tester, String text) async {
    await tester.tap(find.text(text));
    await tester.pumpAndSettle();
  }

  testWidgets('recommended_disabled_lists_items_without_recommendation', (
    tester,
  ) async {
    await open(tester);
    final button = find.widgetWithText(TextButton, 'Use recommended answers');
    expect(tester.widget<TextButton>(button).onPressed, isNull);
    expect(find.text('No recommendation for item(s) 2.'), findsOneWidget);
    expect(find.text('Some background'), findsNothing);
    await tap(tester, 'Context');
    expect(find.text('Some background'), findsOneWidget);
  });

  testWidgets('partial_answer_shows_remaining', (tester) async {
    var attempts = 0;
    inbox.session.reply<DecisionView>(#decisionAnswer, (_) {
      if (++attempts == 1) return const RpcFailure(-32004, 'unavailable');
      return _result(answers: [_choice(1, 'first')]);
    });
    await open(tester);
    await tap(tester, 'First choice');
    await tap(tester, 'Send answers');
    final answers = inbox.calls(#decisionAnswer);
    expect(answers, hasLength(2));
    expect(answers.first[#requestId], answers.last[#requestId]);
    expect(answers.last[#requestId], isNotEmpty);
    expect(answers.last[#id], 7);
    expect(answers.last[#expectedVersion], 1);
    expect(
      answers.last[#answer],
      isA<DecisionAnswerInput_Picks>().having(
        (answer) => answer.picks,
        'picks',
        [const DecisionPickView.choice(item: 1, key: 'first')],
      ),
    );
    expect(find.text('Saved answer: First choice'), findsOneWidget);
    expect(find.text('1 item left. Your answers are saved.'), findsOneWidget);
  });

  testWidgets('text_pick_for_optionless_item', (tester) async {
    inbox.session.reply<DecisionView>(
      #decisionAnswer,
      (_) => _result(answers: [_text(2, 'My answer')]),
    );
    await open(tester);
    await tester.enterText(find.byType(TextFormField), 'My answer');
    await tester.pump();
    await tap(tester, 'Send answers');
    expect(
      inbox.calls(#decisionAnswer).last[#answer],
      isA<DecisionAnswerInput_Picks>().having(
        (answer) => answer.picks,
        'picks',
        [const DecisionPickView.text(item: 2, text: 'My answer')],
      ),
    );
  });

  testWidgets('answered_decision_locks_items', (tester) async {
    result = _result(
      status: 'answered',
      answers: [_choice(1, 'first'), _text(2, 'Already saved')],
    );
    await open(tester);
    expect(find.text('Saved answer: First choice'), findsOneWidget);
    expect(find.text('Saved answer: Already saved'), findsOneWidget);
    expect(find.text('Send answers'), findsNothing);
    expect(find.byType(TextFormField), findsNothing);
  });

  testWidgets('decision_closed_error_reloads', (tester) async {
    inbox.session.reply<DecisionView>(#decisionAnswer, (_) {
      result = _result(status: 'cancelled');
      return const RpcFailure(-32000, 'decision_closed: already closed');
    });
    await open(tester);
    await tap(tester, 'First choice');
    await tap(tester, 'Send answers');
    expect(find.text('This decision was cancelled.'), findsOneWidget);
    expect(find.text('Send answers'), findsNothing);
    expect(names().last, #decisionShow);
    expect(inbox.calls(#decisionShow).last, {#id: 7});
  });

  testWidgets(
    'stale_recommendations_reload_the_review',
    (tester) async {
      result = _result(items: [_items.first]);
      inbox.session.reply<DecisionView>(#decisionAnswer, (_) {
        result = _result(version: 2);
        return const RpcFailure(-32003, 'decision_conflict');
      });
      await open(
        tester,
        size: defaultTargetPlatform == TargetPlatform.macOS
            ? const Size(720, 800)
            : const Size(390, 844),
      );
      await tap(tester, 'Use recommended answers');
      final answer = inbox.calls(#decisionAnswer).single;
      expect(answer[#expectedVersion], 1);
      expect(
        answer[#answer],
        isA<DecisionAnswerInput_RecommendedItems>().having(
          (input) => input.items,
          'items',
          [1],
        ),
      );
      expect(names().last, #decisionShow);
      expect(find.text('2. Second question?'), findsOneWidget);
    },
    variant: const TargetPlatformVariant({
      TargetPlatform.macOS,
      TargetPlatform.iOS,
      TargetPlatform.android,
    }),
  );

  testWidgets('inbox_event_reloads_the_linked_decision', (tester) async {
    await open(tester);
    result = _result(status: 'cancelled');
    inbox.events.add(const WatchEvent.inbox(id: 13));
    await tester.pumpAndSettle();
    expect(inbox.session.calls, hasLength(1));
    inbox.events.add(const WatchEvent.inbox(id: 12));
    await tester.pumpAndSettle();
    expect(inbox.session.calls, hasLength(2));
    expect(find.text('This decision was cancelled.'), findsOneWidget);
  });

  testWidgets('recommendations_preserve_saved_answers', (tester) async {
    result = _result(
      items: [_items.first, _items.first],
      answers: [_text(1, 'Keep my answer')],
    );
    inbox.session.reply<DecisionView>(
      #decisionAnswer,
      (_) => _result(status: 'answered'),
    );
    await open(tester);
    await tap(tester, 'Use recommended answers');
    expect(
      inbox.calls(#decisionAnswer).last[#answer],
      isA<DecisionAnswerInput_RecommendedItems>().having(
        (input) => input.items,
        'items',
        [2],
      ),
    );
  });

  testWidgets('missing_version_blocks_the_answer', (tester) async {
    result = _result(version: null);
    await open(tester);
    await tap(tester, 'First choice');
    await tap(tester, 'Send answers');
    expect(
      find.text(
        'The decision version is missing. Update the Krill app and daemon.',
      ),
      findsOneWidget,
    );
    expect(inbox.calls(#decisionAnswer), isEmpty);
  });

  testWidgets('unknown_status_is_neither_open_nor_closed', (tester) async {
    result = _result(status: 'reopened');
    await open(tester);
    expect(find.text('Send answers'), findsNothing);
    expect(find.text('This decision was cancelled.'), findsNothing);
    expect(find.text('All answers are saved.'), findsNothing);
  });
}
