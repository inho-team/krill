import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/inbox/inbox_detail.dart';
import 'package:krill_app/inbox/wiki_batch_review.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/inbox/views.dart';
import 'package:krill_app/src/rust/api/watch/event.dart';
import 'package:krill_app/src/rust/api/wiki/views.dart';
import 'package:krill_app/widgets/patch_view.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_inbox.dart';

final _item = inboxItem(
  1,
  kind: 'wiki_batch',
  title: 'Wiki proposal',
  body: '',
);

WikiBatchView _batch({
  String status = 'pending',
  List<String> decisions = const ['pending', 'pending', 'pending'],
}) => wikiBatch(
  status: status,
  changes: [
    for (final (index, decision) in decisions.indexed)
      wikiChange(
        'pages/${String.fromCharCode(97 + index)}.md',
        decision: decision,
        reason: 'Update page',
        diff: '@@ -1 +1 @@\n-old\n+new',
      ),
  ],
  dismiss: const [WikiDismissedView(firstLine: 'A note to drop')],
);

void main() {
  late FakeInbox inbox;
  late WikiBatchView current;

  setUp(() {
    inbox = FakeInbox();
    current = _batch();
    inbox.session
      ..reply<InboxItemView>(#inboxShow, (_) => _item)
      ..reply<WikiBatchView>(#wikiBatchShow, (call) {
        expect(call.namedArguments, {#id: 42});
        return current;
      });
  });
  tearDown(() => inbox.dispose());

  Future<void> open(WidgetTester tester, {String locale = 'en'}) async {
    await tester.binding.setSurfaceSize(const Size(380, 1200));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        locale: Locale(locale),
        home: Scaffold(
          body: InboxDetail(
            item: _item,
            rpc: inbox.rpc,
            events: inbox.events.stream,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  void applied({int excluded = 0, int conflict = 0}) {
    current = _batch(
      status: excluded + conflict == 0 ? 'applied' : 'partial',
      decisions: [
        'applied',
        if (excluded > 0) 'excluded' else 'applied',
        if (conflict > 0) 'conflict' else 'applied',
      ],
    );
  }

  WikiBatchResultView applyResult({int excluded = 0, int conflict = 0}) {
    applied(excluded: excluded, conflict: conflict);
    return WikiBatchResultView(
      status: current.status,
      applied: 3 - excluded - conflict,
      excluded: excluded,
      conflict: conflict,
    );
  }

  testWidgets('forwarded_change_is_labeled_in_korean', (tester) async {
    current = _batch(status: 'partial', decisions: ['forwarded']);
    await open(tester, locale: 'ko');
    expect(find.text('넘김'), findsOneWidget);
    expect(inbox.calls(#wikiBatchApply), isEmpty);
  });

  testWidgets('exclude_matches_unchecked_paths', (tester) async {
    inbox.session.reply<WikiBatchResultView>(
      #wikiBatchApply,
      (_) => applyResult(excluded: 1),
    );
    await open(tester);
    await tester.tap(find.byType(Checkbox).at(1));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Apply 2'));
    await tester.pumpAndSettle();
    final params = inbox.calls(#wikiBatchApply).single;
    expect(params[#id], 42);
    expect(params[#exclude], ['pages/b.md']);
    expect(inbox.calls(#wikiBatchShow), hasLength(2));
    expect(find.text('Excluded'), findsOneWidget);
  });

  testWidgets('all_excluded_disables_apply', (tester) async {
    await open(tester, locale: 'ko');
    for (var index = 0; index < 3; index++) {
      await tester.tap(find.byType(Checkbox).at(index));
      await tester.pumpAndSettle();
    }
    final button = find.widgetWithText(FilledButton, '0건 적용하기');
    expect(tester.widget<FilledButton>(button).onPressed, isNull);
    expect(find.text('모두 뺐어요. 거절할까요?'), findsOneWidget);
    expect(inbox.calls(#wikiBatchApply), isEmpty);
  });

  testWidgets('reject_requires_confirmation', (tester) async {
    inbox.session.reply<void>(#wikiBatchReject, (_) {
      current = _batch(
        status: 'rejected',
        decisions: List.filled(3, 'excluded'),
      );
      return null;
    });
    await open(tester, locale: 'ko');
    await tester.tap(find.text('거절'));
    await tester.pumpAndSettle();
    final dialog = find.byType(AlertDialog);
    expect(dialog, findsOneWidget);
    expect(find.text('묶음 전체를 버려요. 근거 노트도 다시 제안되지 않아요'), findsOneWidget);
    expect(inbox.calls(#wikiBatchReject), isEmpty);
    await tester.tap(find.descendant(of: dialog, matching: find.text('취소')));
    await tester.pumpAndSettle();
    expect(inbox.calls(#wikiBatchReject), isEmpty);
    await tester.tap(find.text('거절'));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: dialog, matching: find.text('거절')));
    await tester.pumpAndSettle();
    final reject = inbox.calls(#wikiBatchReject).single;
    expect(reject[#id], 42);
    expect(reject[#requestId], isNotEmpty);
    expect(find.byType(Checkbox), findsNothing);
  });

  testWidgets('apply_retry_after_disconnect_sends_same_key', (tester) async {
    var attempts = 0;
    inbox.session.reply<WikiBatchResultView>(#wikiBatchApply, (_) {
      if (++attempts == 1) return const RpcFailure(-32004, 'unavailable');
      return applyResult();
    });
    await open(tester);
    await tester.tap(find.text('Apply 3'));
    await tester.pumpAndSettle();
    final calls = inbox.calls(#wikiBatchApply);
    expect(calls, hasLength(2));
    expect(calls.first[#requestId], isNotEmpty);
    expect(calls.last, calls.first);
  });

  testWidgets('already_applied_batch_is_read_only', (tester) async {
    applied();
    await open(tester);
    expect(find.byType(Checkbox), findsNothing);
    expect(find.byType(FilledButton), findsNothing);
    expect(find.text('Reject'), findsNothing);
    expect(find.text('Applied'), findsNWidgets(3));
  });

  testWidgets('conflict_result_shows_note', (tester) async {
    inbox.session.reply<WikiBatchResultView>(
      #wikiBatchApply,
      (_) => applyResult(conflict: 1),
    );
    await open(tester, locale: 'ko');
    await tester.tap(find.text('3건 적용하기'));
    await tester.pumpAndSettle();
    expect(find.text('적용 2건 · 제외 0건 · 충돌 1건'), findsOneWidget);
    expect(find.text('그사이 파일이 바뀌어 적용하지 않았어요. 다음 정리 때 다시 제안돼요'), findsOneWidget);
    expect(find.text('충돌'), findsOneWidget);
    expect(find.byType(Checkbox), findsNothing);
  });

  testWidgets('forbidden_shows_approval_connection_text', (tester) async {
    inbox.session.reply<WikiBatchResultView>(
      #wikiBatchApply,
      (_) => const RpcFailure(-32000, 'wiki_forbidden: desktop required'),
    );
    await open(tester, locale: 'ko');
    await tester.tap(find.text('3건 적용하기'));
    await tester.pumpAndSettle();
    expect(
      find.text('이 연결에서는 승인할 수 없어요. Krill 앱이나 페어링한 기기에서 열어 주세요'),
      findsOneWidget,
    );
  });

  testWidgets('diffs_expanded_when_three_or_fewer', (tester) async {
    await open(tester);
    expect(find.byType(PatchView), findsNWidgets(3));
    expect(find.text('A note to drop'), findsNothing);
    await tester.ensureVisible(find.text('Notes to drop (1)'));
    await tester.tap(find.text('Notes to drop (1)'));
    await tester.pumpAndSettle();
    expect(find.text('A note to drop'), findsOneWidget);

    current = _batch(decisions: List.filled(4, 'pending'));
    inbox.events.add(const WatchEvent.wiki(batch: 43));
    await tester.pumpAndSettle();
    expect(inbox.calls(#wikiBatchShow), hasLength(1));
    await tester.pumpWidget(const SizedBox.shrink());
    await open(tester);
    expect(find.byType(PatchView), findsNothing);
  });

  testWidgets('matching_wiki_event_refreshes_open_detail', (tester) async {
    await open(tester);
    applied();
    inbox.events.add(const WatchEvent.wiki(batch: 42));
    await tester.pumpAndSettle();
    expect(inbox.calls(#wikiBatchShow), hasLength(2));
    expect(find.byType(Checkbox), findsNothing);
  });

  testWidgets('wiki_synced_event_refreshes_open_detail', (tester) async {
    await open(tester);
    inbox.events.add(const WatchEvent.wikiSynced());
    await tester.pumpAndSettle();
    expect(inbox.calls(#wikiBatchShow), hasLength(2));
  });

  testWidgets('curator_check_failure_skips_the_batch_read', (tester) async {
    var checks = 0;
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        locale: const Locale('en'),
        home: Scaffold(
          body: WikiBatchReview(
            batch: 42,
            rpc: inbox.rpc,
            events: inbox.events.stream,
            verifyCurator: () async {
              checks++;
              throw const RpcFailure(-32000, 'wiki_review_curator_changed');
            },
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(checks, 1);
    expect(inbox.calls(#wikiBatchShow), isEmpty);
    expect(
      find.text('The curator changed. Check the wiki again.'),
      findsOneWidget,
    );
  });
}
