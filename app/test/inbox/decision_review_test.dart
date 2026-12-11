import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/inbox/decision_review.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_rpc.dart';

const _option = {'key': 'first', 'label': 'First choice', 'tradeoff': 'Faster'};
const _items = [
  {
    'question': 'First question?',
    'context': 'Some background',
    'options': [_option],
    'recommended': 'first',
  },
  {'question': 'Second question?', 'options': [], 'recommended': null},
];

JsonObject _result({
  String status = 'open',
  int version = 1,
  JsonObject answers = const {},
  List<JsonObject> items = _items,
}) => {
  'decision': {
    'id': 7,
    'inbox_id': 12,
    'version': version,
    'status': status,
    'title': 'This decision',
    'items': items,
    'answers': answers,
  },
};

void main() {
  late FakeRpc rpc;
  late JsonObject result;

  setUp(() {
    rpc = FakeRpc();
    result = _result();
    rpc.reply('orch.decision_show', (_) => result);
  });
  tearDown(() => rpc.events.close());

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
            call: rpc.call,
            raw: rpc.events.stream,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(rpc.calls.first.$1, 'orch.decision_show');
    expect(rpc.calls.first.$2, {'id': 7});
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
    rpc.reply('orch.decision_answer', (_) {
      if (++attempts == 1) return const RpcFailure(-32004, 'unavailable');
      return _result(
        answers: {
          '1': {'choice': 'first'},
        },
      );
    });
    await open(tester);
    await tap(tester, 'First choice');
    await tap(tester, 'Send answers');
    expect(rpc.calls[1], rpc.calls[2]);
    expect(rpc.calls[2].$2, {
      'id': 7,
      'request_id': isNotEmpty,
      'expected_version': 1,
      'picks': [
        {'type': 'choice', 'item': 1, 'key': 'first'},
      ],
    });
    expect(find.text('Saved answer: First choice'), findsOneWidget);
    expect(find.text('1 item left. Your answers are saved.'), findsOneWidget);
  });

  testWidgets('text_pick_for_optionless_item', (tester) async {
    rpc.reply(
      'orch.decision_answer',
      (_) => _result(
        answers: {
          '2': {'text': 'My answer'},
        },
      ),
    );
    await open(tester);
    await tester.enterText(find.byType(TextFormField), 'My answer');
    await tester.pump();
    await tap(tester, 'Send answers');
    expect(rpc.calls.last.$2['picks'], [
      {'type': 'text', 'item': 2, 'text': 'My answer'},
    ]);
  });

  testWidgets('answered_decision_locks_items', (tester) async {
    result = _result(
      status: 'answered',
      answers: {
        '1': {'choice': 'first'},
        '2': {'text': 'Already saved'},
      },
    );
    await open(tester);
    expect(find.text('Saved answer: First choice'), findsOneWidget);
    expect(find.text('Saved answer: Already saved'), findsOneWidget);
    expect(find.text('Send answers'), findsNothing);
    expect(find.byType(TextFormField), findsNothing);
  });

  testWidgets('decision_closed_error_reloads', (tester) async {
    rpc.reply('orch.decision_answer', (_) {
      result = _result(status: 'cancelled');
      return const RpcFailure(-32000, 'decision_closed: already closed');
    });
    await open(tester);
    await tap(tester, 'First choice');
    await tap(tester, 'Send answers');
    expect(find.text('This decision was cancelled.'), findsOneWidget);
    expect(find.text('Send answers'), findsNothing);
    expect(rpc.calls.last.$1, 'orch.decision_show');
    expect(rpc.calls.last.$2, {'id': 7});
  });

  testWidgets(
    'stale_recommendations_reload_the_review',
    (tester) async {
      result = _result(items: [_items.first]);
      rpc.reply('orch.decision_answer', (_) {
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
      expect(rpc.calls[1].$2['expected_version'], 1);
      expect(rpc.calls[1].$2['recommended_items'], [1]);
      expect(rpc.calls.last.$1, 'orch.decision_show');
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
    rpc.events.add({'type': 'inbox', 'id': 13});
    await tester.pumpAndSettle();
    expect(rpc.calls, hasLength(1));
    rpc.events.add({'type': 'inbox', 'id': 12});
    await tester.pumpAndSettle();
    expect(rpc.calls, hasLength(2));
    expect(find.text('This decision was cancelled.'), findsOneWidget);
  });

  testWidgets('recommendations_preserve_saved_answers', (tester) async {
    result = _result(
      items: [_items.first, _items.first],
      answers: {
        '1': {'text': 'Keep my answer'},
      },
    );
    rpc.reply('orch.decision_answer', (_) => _result(status: 'answered'));
    await open(tester);
    await tap(tester, 'Use recommended answers');
    expect(rpc.calls.last.$2['recommended'], isTrue);
    expect(rpc.calls.last.$2['recommended_items'], [2]);
    expect(rpc.calls.last.$2['picks'], isNull);
  });
}
