import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/inbox/inbox_detail.dart';
import 'package:krill_app/inbox/inbox_model.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/widgets/patch_view.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_rpc.dart';

const _item = <String, dynamic>{
  'id': 1,
  'kind': 'wiki_batch',
  'title': 'Wiki proposal',
  'body': '',
  'created_at': 1,
  'wiki_batch': 42,
};

JsonObject _batch({
  String status = 'pending',
  List<String> decisions = const ['pending', 'pending', 'pending'],
}) => {
  'id': 42,
  'status': status,
  'changes': [
    for (final (index, decision) in decisions.indexed)
      {
        'path': 'pages/${String.fromCharCode(97 + index)}.md',
        'op': 'update',
        'reason': 'Update page',
        'decision': decision,
        'diff': '@@ -1 +1 @@\n-old\n+new',
      },
  ],
  'dismiss': [
    {'kind': 'note', 'id': 4, 'first_line': 'A note to drop'},
  ],
};

void main() {
  late FakeRpc rpc;
  late JsonObject current;

  setUp(() {
    rpc = FakeRpc();
    current = _batch();
    rpc.reply('bots.inbox_show', (_) => {'item': _item});
    rpc.reply('wiki.batch_show', (params) {
      expect(params, {'id': 42});
      return current;
    });
  });
  tearDown(() => rpc.events.close());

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
            item: InboxItem.fromJson(_item),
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

  JsonObject applyResult({int excluded = 0, int conflict = 0}) {
    applied(excluded: excluded, conflict: conflict);
    return {
      'status': current['status'],
      'applied': 3 - excluded - conflict,
      'excluded': excluded,
      'conflict': conflict,
      'dismissed': 1,
      'commit': 'abc',
    };
  }

  testWidgets('forwarded_change_is_labeled_in_korean', (tester) async {
    current = _batch(status: 'partial', decisions: ['forwarded']);
    await open(tester, locale: 'ko');
    expect(find.text('넘김'), findsOneWidget);
    expect(callsTo('wiki.batch_apply'), isEmpty);
  });

  testWidgets('exclude_matches_unchecked_paths', (tester) async {
    rpc.reply('wiki.batch_apply', (_) => applyResult(excluded: 1));
    await open(tester);
    await tester.tap(find.byType(Checkbox).at(1));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Apply 2'));
    await tester.pumpAndSettle();
    final params = callsTo('wiki.batch_apply').single;
    expect(params['id'], 42);
    expect(params['exclude'], ['pages/b.md']);
    expect(callsTo('wiki.batch_show'), hasLength(2));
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
    expect(callsTo('wiki.batch_apply'), isEmpty);
  });

  testWidgets('reject_requires_confirmation', (tester) async {
    rpc.reply('wiki.batch_reject', (_) {
      current = _batch(
        status: 'rejected',
        decisions: List.filled(3, 'excluded'),
      );
      return {'next': null};
    });
    await open(tester, locale: 'ko');
    await tester.tap(find.text('거절'));
    await tester.pumpAndSettle();
    final dialog = find.byType(AlertDialog);
    expect(dialog, findsOneWidget);
    expect(find.text('묶음 전체를 버려요. 근거 노트도 다시 제안되지 않아요'), findsOneWidget);
    expect(callsTo('wiki.batch_reject'), isEmpty);
    await tester.tap(find.descendant(of: dialog, matching: find.text('취소')));
    await tester.pumpAndSettle();
    expect(callsTo('wiki.batch_reject'), isEmpty);
    await tester.tap(find.text('거절'));
    await tester.pumpAndSettle();
    await tester.tap(find.descendant(of: dialog, matching: find.text('거절')));
    await tester.pumpAndSettle();
    expect(callsTo('wiki.batch_reject').single, {
      'id': 42,
      'key': {
        'caller': {'terminal': 0},
        'request_id': isNotEmpty,
      },
    });
    expect(find.byType(Checkbox), findsNothing);
  });

  testWidgets('apply_retry_after_disconnect_sends_same_key', (tester) async {
    var attempts = 0;
    rpc.reply('wiki.batch_apply', (_) {
      if (++attempts == 1) return const RpcFailure(-32004, 'unavailable');
      return applyResult();
    });
    await open(tester);
    await tester.tap(find.text('Apply 3'));
    await tester.pumpAndSettle();
    final calls = callsTo('wiki.batch_apply');
    expect(calls, hasLength(2));
    expect(calls.first['key'], {
      'caller': {'terminal': 0},
      'request_id': isNotEmpty,
    });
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
    rpc.reply('wiki.batch_apply', (_) => applyResult(conflict: 1));
    await open(tester, locale: 'ko');
    await tester.tap(find.text('3건 적용하기'));
    await tester.pumpAndSettle();
    expect(find.text('적용 2건 · 제외 0건 · 충돌 1건'), findsOneWidget);
    expect(find.text('그사이 파일이 바뀌어 적용하지 않았어요. 다음 정리 때 다시 제안돼요'), findsOneWidget);
    expect(find.text('충돌'), findsOneWidget);
    expect(find.byType(Checkbox), findsNothing);
  });

  testWidgets('forbidden_shows_approval_connection_text', (tester) async {
    rpc.reply(
      'wiki.batch_apply',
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
    rpc.events.add({'type': 'wiki', 'kind': 'batch_ready', 'batch': 43});
    await tester.pumpAndSettle();
    expect(callsTo('wiki.batch_show'), hasLength(1));
    await tester.pumpWidget(const SizedBox.shrink());
    await open(tester);
    expect(find.byType(PatchView), findsNothing);
  });

  testWidgets('matching_wiki_event_refreshes_open_detail', (tester) async {
    await open(tester);
    applied();
    rpc.events.add({'type': 'wiki', 'kind': 'applied', 'batch': 42});
    await tester.pumpAndSettle();
    expect(callsTo('wiki.batch_show'), hasLength(2));
    expect(find.byType(Checkbox), findsNothing);
  });
}
