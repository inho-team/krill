import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/mobile/changes_screen.dart';
import 'package:krill_app/editor/mobile/diff_screen.dart';
import 'package:krill_app/mobile/chat_screen.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/git/views.dart' hide GitLogView;
import 'package:krill_app/src/rust/api/git/views.dart' as views show GitLogView;
import 'package:krill_app/scm/git_log_view.dart';
import 'package:krill_app/scm/scm_panel.dart';
import 'package:material_ui/material_ui.dart';

import '../editor/mobile/changes_screen_test.dart'
    show
        makeTestFleet,
        origin,
        replyStatus,
        status,
        stubScmReads,
        workspaceStatus,
        testApp,
        testFleet;
import '../editor/mobile/fake_editor_daemon.dart';
import '../support/fake_scm.dart' show commitView, entryView;

void main() {
  late FakeEditorDaemon daemon;
  late GitStatusView repo;

  setUp(() {
    const term = TermInfo(
      id: 5,
      label: 'Session',
      agent: 'claude',
      cwd: '/workspace/subfolder',
    );
    daemon = FakeEditorDaemon(termsById: {term.id: term});
    repo = workspaceStatus(
      entries: [entryView('src/code.rs', 'M', '.')],
      ahead: 1,
    );
    stubScmReads(daemon);
    replyStatus(daemon, () => repo);
    daemon.replies['git.diff'] = (_) => {'text': '', 'binary': true};
    daemon.typed
      ..reply<GitBranchesView>(
        #gitBranches,
        (_) => const GitBranchesView(
          local: [LocalBranchView(name: 'main')],
          remote: [],
        ),
      )
      ..reply<views.GitLogView>(
        #gitLog,
        (_) => views.GitLogView(
          commits: [
            commitView(
              'hash-1',
              short: 'abc1',
              subject: 'Initial commit',
              time: 1760000000,
            ),
          ],
        ),
      );
  });

  Future<void> tap(WidgetTester tester, Finder target) async {
    await tester.ensureVisible(target);
    await tester.tap(target);
    await tester.pumpAndSettle();
  }

  Future<void> openChangesMenu(WidgetTester tester) async {
    final fleet = await testFleet(daemon);
    await tester.pumpWidget(
      testApp(
        ChatScreen(
          fleet: fleet,
          session: SessionRef(
            machineId: origin.machineId,
            space: origin.space,
            term: daemon.terms[5]!,
          ),
          onTerminal: () {},
          openChat: (_, _) async => ChatFeed(const Stream.empty(), () async {}),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tap(tester, find.byTooltip('More'));
    await tap(tester, find.text('View changes'));
  }

  List<JsonObject> calls(String method) => [
    for (final (name, params) in daemon.calls)
      if (name == method) params,
  ];
  List<Map<Symbol, dynamic>> typed(Symbol member) => daemon.typedCalls(member);

  testWidgets('changes_menu_opens_scm_panel', (tester) async {
    await openChangesMenu(tester);
    expect(find.text('Source control'), findsOneWidget);
    expect(tester.widget<ScmPanel>(find.byType(ScmPanel)).phone, isTrue);
    expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isTrue);
    expect(find.widgetWithText(TextField, 'Commit message'), findsOneWidget);
  });

  testWidgets('file_tap_opens_plan7_diff_screen', (tester) async {
    await openChangesMenu(tester);
    await tap(tester, find.text('src/code.rs'));
    final diff = tester.widget<DiffScreen>(find.byType(DiffScreen));
    expect(diff.origin.term.id, origin.term.id);
    expect(diff.root, '/workspace');
    expect(diff.entry.path, 'src/code.rs');
    expect(diff.entry.staged, isTrue);
    expect(calls('git.diff').map((call) => call['staged']), [false, true]);
  });

  testWidgets('phone_confirms_push_checkout_pick_revert_abort', (tester) async {
    Future<void> confirm(Symbol member, String label) async {
      expect(find.byType(AlertDialog), findsOneWidget);
      expect(typed(member), isEmpty);
      await tap(tester, find.widgetWithText(FilledButton, label));
      expect(typed(member).single[#requestId], isNotEmpty);
    }

    daemon.typed
      ..reply<CheckoutView>(#gitCheckout, (_) => const CheckoutView())
      ..reply<PickOutcomeView>(
        #gitCherryPick,
        (_) => const PickOutcomeView.done(head: ''),
      )
      ..reply<PickOutcomeView>(
        #gitRevert,
        (_) => const PickOutcomeView.done(head: ''),
      )
      ..reply<PickOutcomeView>(#gitSequence, (_) {
        repo = workspaceStatus(
          entries: [entryView('src/code.rs', 'M', '.')],
          ahead: 1,
        );
        return const PickOutcomeView.done(head: '');
      })
      ..reply<JobStartedView>(#gitPush, (_) => const JobStartedView(job: 1));
    await openChangesMenu(tester);

    await tap(tester, find.text('Branch'));
    await tap(tester, find.text('main'));
    await confirm(#gitCheckout, 'Switch branch');

    await tap(tester, find.text('Open history'));
    await tester.longPress(find.text('Initial commit'));
    await tester.pumpAndSettle();
    await tap(tester, find.text('Cherry-pick'));
    await confirm(#gitCherryPick, 'Cherry-pick');
    await tap(tester, find.text('Revert'));
    await confirm(#gitRevert, 'Revert');
    await tester.pageBack();
    await tester.pumpAndSettle();

    repo = workspaceStatus(
      entries: [entryView('src/code.rs', 'M', '.')],
      operation: const GitOperationView.revert(),
      ahead: 1,
    );
    daemon.emitReconnected();
    await tester.pumpAndSettle();
    await tap(tester, find.text('Abort'));
    await confirm(#gitSequence, 'Abort');
    expect(typed(#gitSequence).single[#action], 'abort');

    await tap(tester, find.text('Push ↑1'));
    await confirm(#gitPush, 'Push');
  });

  testWidgets('history_opens_git_log_view', (tester) async {
    daemon.typed.reply<PickOutcomeView>(#gitCherryPick, (_) {
      repo = workspaceStatus(
        entries: [entryView('src/code.rs', 'M', '.')],
        operation: const GitOperationView.cherryPick(),
        ahead: 1,
      );
      return const PickOutcomeView.conflict(files: ['src/code.rs']);
    });
    await openChangesMenu(tester);
    await tap(tester, find.text('Open history'));
    final history = tester.widget<GitLogView>(find.byType(GitLogView));
    expect(history.phone, isTrue);
    expect(find.text('History · workspace'), findsOneWidget);
    expect(typed(#gitLog).where((call) => call[#limit] == 50), hasLength(1));

    await tester.longPress(find.text('Initial commit'));
    await tester.pumpAndSettle();
    await tap(tester, find.text('Cherry-pick'));
    await tap(tester, find.widgetWithText(FilledButton, 'Cherry-pick'));
    expect(find.byType(GitLogView), findsNothing);
    expect(find.text('Source control'), findsOneWidget);
    expect(find.text('Abort'), findsOneWidget);
  });

  testWidgets('resuming_with_replaced_machine_reloads_status', (tester) async {
    final replacement = FakeEditorDaemon();
    stubScmReads(replacement);
    replyStatus(replacement, () => status([entryView('new.rs', '.', 'M')]));
    final (fleet, store) = await makeTestFleet([daemon, replacement]);
    addTearDown(() {
      fleet.dispose();
      store.dispose();
    });
    await tester.pumpWidget(
      testApp(
        ChangesScreen(
          fleet: fleet,
          machineId: origin.machineId,
          root: '/workspace',
          origin: origin,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('src/code.rs'), findsOneWidget);
    fleet.pause();
    await fleet.resume();
    await tester.pumpAndSettle();
    expect(find.text('new.rs'), findsOneWidget);
  });

  testWidgets('closing_screen_disposes_model', (tester) async {
    await openChangesMenu(tester);
    final model = tester.widget<ScmPanel>(find.byType(ScmPanel)).model;
    var closed = false;
    model.notices.listen(null, onDone: () => closed = true);
    daemon.emitReconnected();
    await tester.pumpAndSettle();
    expect(typed(#gitStatus), hasLength(2));

    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(closed, isTrue);
    expect(find.byType(ChatScreen), findsOneWidget);
    daemon.emitReconnected();
    await tester.pumpAndSettle();
    expect(typed(#gitStatus), hasLength(2));
  });
}
