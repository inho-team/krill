import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/inbox/inbox_detail.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/inbox/views.dart';
import 'package:krill_app/src/rust/api/watch/event.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_inbox.dart';

ProposalView _proposal(int id, {String op = 'add'}) => proposalView(
  id,
  op: op,
  targetText: op == 'replace' ? 'Old preference' : null,
  text: 'New preference $id',
);

void main() {
  late FakeInbox inbox;
  late List<ProposalView> proposals;
  late String? broken;

  setUp(() {
    inbox = FakeInbox();
    proposals = [_proposal(1), _proposal(2), _proposal(3)];
    broken = null;
    inbox.session
      ..reply<List<BotView>>(
        #botList,
        (_) => const [
          BotView(name: 'web'),
          BotView(name: 'ops'),
          BotView(name: 'archived', archivedAt: 1),
        ],
      )
      ..reply<MemoryView>(
        #memoryShow,
        (call) => MemoryView(
          broken: call.namedArguments[#bot] == 'web' ? broken : null,
          pending: call.namedArguments[#bot] == 'web' ? proposals : [],
        ),
      );
  });
  tearDown(() => inbox.dispose());

  Future<void> open(WidgetTester tester, {String? brokenBot}) async {
    final item = inboxItem(
      1,
      kind: brokenBot == null ? 'bot_memory' : 'bot_memory_broken',
      title: 'Memory proposals',
      body: '',
      bot: brokenBot,
    );
    inbox.session.reply<InboxItemView>(#inboxShow, (_) => item);
    await tester.binding.setSurfaceSize(const Size(380, 1000));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        locale: const Locale('ko'),
        home: Scaffold(
          body: InboxDetail(
            item: item,
            rpc: inbox.rpc,
            events: inbox.events.stream,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, Finder finder) async {
    await tester.tap(finder);
    await tester.pumpAndSettle();
  }

  testWidgets('only_picked_proposals_are_sent', (tester) async {
    var attempts = 0;
    inbox.session.reply<List<ProposalView>>(#memoryDecide, (_) {
      if (++attempts == 1) return const RpcFailure(-32004, 'unavailable');
      return [
        proposalView(1, status: 'approved', text: 'New preference 1'),
        proposalView(3, status: 'rejected', text: 'New preference 3'),
      ];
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
    final calls = inbox.calls(#memoryDecide);
    expect(calls, hasLength(2));
    expect(calls.first[#requestId], isNotEmpty);
    expect(calls.first[#decisions], [
      const MemoryDecisionView(id: 1, pick: 'approve'),
      const MemoryDecisionView(id: 3, pick: 'reject'),
    ]);
    expect(calls.last, calls.first);
    expect(find.text('New preference 2'), findsOneWidget);
    expect(find.text('승인'), findsOneWidget);
  });

  testWidgets('approve_all_selects_without_sending', (tester) async {
    await open(tester);
    await tap(tester, find.text('모두 승인'));
    expect(find.text('결정 보내기(3건)'), findsOneWidget);
    expect(inbox.calls(#memoryDecide), isEmpty);
  });

  testWidgets('broken_bot_disables_choices', (tester) async {
    broken = '업무 프로세스 제목이 없어요';
    await open(tester);
    expect(find.text('MEMORY.md 형식이 깨져 승인할 수 없어요: $broken'), findsOneWidget);
    await tap(tester, find.text('승인').first);
    await tap(tester, find.text('거절').first);
    await tap(tester, find.text('모두 승인'));
    expect(find.text('결정 보내기(0건)'), findsOneWidget);
    expect(inbox.calls(#memoryDecide), isEmpty);
  });

  testWidgets('conflict_reason_shown', (tester) async {
    inbox.session.reply<List<ProposalView>>(#memoryDecide, (_) {
      final first = proposals.removeAt(0);
      final conflict = proposalView(
        first.id,
        status: 'conflict',
        text: first.text,
        reason: '원래 줄이 바뀌었어요',
      );
      inbox.events.add(const WatchEvent.inbox(id: 1));
      return [conflict];
    });
    await open(tester);
    await tap(tester, find.text('승인').first);
    await tap(tester, find.text('결정 보내기(1건)'));
    expect(find.text('원래 줄이 바뀌었어요'), findsOneWidget);
    expect(inbox.calls(#botList), hasLength(2));
  });

  testWidgets('queries_each_active_bot_once', (tester) async {
    await open(tester);
    expect(inbox.calls(#botList), [
      {#includeArchived: false},
    ]);
    expect(inbox.calls(#memoryShow).map((params) => params[#bot]), [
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
    expect(inbox.calls(#memoryShow).map((params) => params[#bot]), ['web']);
    expect(find.text('MEMORY.md 형식이 깨져 승인할 수 없어요: $broken'), findsOneWidget);
    expect(find.text('승인'), findsNothing);
  });
}
