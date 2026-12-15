import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/desktop/side_panel.dart';
import 'package:krill_app/desktop/tab_row.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/scm/scm_model.dart';
import 'package:krill_app/scm/scm_panel.dart';
import 'package:krill_app/src/rust/api/git/views.dart';

import 'package:material_ui/material_ui.dart';

import '../support/fake_scm.dart';

void main() {
  late FakeScm scm;

  setUp(() {
    scm = FakeScm();
    scm.status = statusView(ahead: 1);
    scm.branches = const GitBranchesView(
      local: [LocalBranchView(name: 'other', worktree: '/other')],
      remote: [],
    );
    scm.session
      ..reply<PickOutcomeView>(
        #gitSequence,
        (_) => const PickOutcomeView.done(head: ''),
      )
      ..reply<JobStartedView>(#gitPush, (_) => const JobStartedView(job: 1));
  });

  tearDown(() => scm.dispose());

  Future<void> open(WidgetTester tester, {bool phone = false}) async {
    final model = ScmModel(
      rpc: scm.rpc,
      events: scm.events.stream,
      path: '/repo',
    );
    addTearDown(model.dispose);
    await tester.pumpWidget(
      KrillApp(
        home: Scaffold(
          body: ScmPanel(model: model, phone: phone),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  Future<void> tap(WidgetTester tester, String text) async {
    final control = find.text(text);
    await tester.ensureVisible(control);
    await tester.tap(control);
    await tester.pumpAndSettle();
  }

  testWidgets('checkbox_stages_and_unstages', (tester) async {
    scm.status = statusView(
      ahead: 1,
      entries: [entryView('file.rs', '.', 'M')],
    );
    scm.session.reply<void>(#gitStage, (_) {
      scm.status = statusView(
        ahead: 1,
        entries: [entryView('file.rs', 'M', '.')],
      );
      return null;
    });
    await open(tester);
    await tester.tap(find.byType(Checkbox));
    await tester.pumpAndSettle();
    expect(scm.calls(#gitStage).single[#files], ['file.rs']);
    expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isTrue);
    await tester.tap(find.byType(Checkbox));
    await tester.pumpAndSettle();
    expect(scm.calls(#gitUnstage).single[#files], ['file.rs']);
  });

  testWidgets('commit_button_disabled_until_staged_and_message', (
    tester,
  ) async {
    await open(tester);
    bool enabled() =>
        tester
            .widget<FilledButton>(find.widgetWithText(FilledButton, 'Commit'))
            .onPressed !=
        null;
    expect(enabled(), isFalse);
    await tester.enterText(find.byType(TextField), 'Save file');
    await tester.pump();
    expect(enabled(), isFalse);
    scm.status = statusView(
      ahead: 1,
      entries: [entryView('file.rs', 'M', '.')],
    );
    scm.emit('git_changed', '/repo');
    await tester.pumpAndSettle();
    expect(enabled(), isTrue);
  });

  testWidgets('operation_banner_actions_call_sequence', (tester) async {
    scm.status = statusView(
      ahead: 1,
      operation: const GitOperationView.cherryPick(),
    );
    await open(tester);
    for (final action in ['Continue', 'Skip', 'Abort']) {
      await tap(tester, action);
    }
    expect(scm.calls(#gitSequence).map((p) => p[#action]), [
      'continue',
      'skip',
      'abort',
    ]);
  });

  testWidgets('merge_banner_has_no_actions', (tester) async {
    scm.status = statusView(
      ahead: 1,
      operation: const GitOperationView.merge(),
    );
    await open(tester);
    expect(find.textContaining('Finish in the terminal.'), findsOneWidget);
    expect(find.text('Continue'), findsNothing);
    expect(find.text('Skip'), findsNothing);
    expect(find.text('Abort'), findsNothing);
  });

  testWidgets('branch_used_by_other_worktree_disabled', (tester) async {
    await open(tester);
    await tap(tester, 'Branch');
    final branch = find.widgetWithText(ListTile, 'other');
    expect(tester.widget<ListTile>(branch).enabled, isFalse);
    expect(find.text('/other'), findsOneWidget);
  });

  testWidgets('pr_link_or_create_button', (tester) async {
    await open(tester);
    expect(find.text('Create PR'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    scm.pr = prView(url: 'https://example.com/pull/41');
    await open(tester);
    expect(find.text('PR #41 · Open'), findsOneWidget);
    expect(find.text('Create PR'), findsNothing);
  });

  testWidgets('branch_not_pushed_offers_push', (tester) async {
    scm.session.reply<JobStartedView>(
      #gitPrCreate,
      (_) => const RpcFailure(-32000, 'branch_not_pushed'),
    );
    await open(tester);
    await tap(tester, 'Create PR');
    await tester.enterText(
      find
          .descendant(
            of: find.byType(AlertDialog),
            matching: find.byType(TextField),
          )
          .first,
      'My PR',
    );
    await tester.pump();
    await tester.tap(find.widgetWithText(FilledButton, 'Create PR'));
    await tester.pumpAndSettle();
    expect(
      find.text('Push the current branch before opening a pull request.'),
      findsOneWidget,
    );
    await tap(tester, 'Push');
    expect(scm.calls(#gitPush), hasLength(1));
  });

  testWidgets('panel_close_disposes_model', (tester) async {
    await tester.pumpWidget(
      KrillApp(
        home: SidePanel(
          kind: DesktopPanelKind.changes,
          space: const Space(id: 'repo', name: 'Repo', path: '/repo'),
          call: (_, _) async => throw StateError('fixture'),
          rpc: scm.rpc,
          events: scm.events.stream,
          onClose: () {},
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(scm.events.hasListener, isTrue);
    await tester.pumpWidget(const SizedBox());
    expect(scm.events.hasListener, isFalse);
  });

  testWidgets('phone_confirms_before_push', (tester) async {
    await open(tester, phone: true);
    await tap(tester, 'Push ↑1');
    expect(scm.calls(#gitPush), isEmpty);
    await tap(tester, 'Cancel');
    expect(scm.calls(#gitPush), isEmpty);
    await tap(tester, 'Push ↑1');
    await tap(tester, 'Push');
    expect(scm.calls(#gitPush), hasLength(1));
  });
  testWidgets('phone_confirms_before_checkout', (tester) async {
    scm.branches = const GitBranchesView(
      local: [LocalBranchView(name: 'main')],
      remote: [],
    );
    scm.session.reply<CheckoutView>(#gitCheckout, (_) => const CheckoutView());
    await open(tester, phone: true);
    await tap(tester, 'Branch');
    await tap(tester, 'main');
    expect(scm.calls(#gitCheckout), isEmpty);
    await tap(tester, 'Switch branch');
    expect(scm.calls(#gitCheckout).single[#branch], 'main');
  });

  testWidgets('phone_confirms_before_sequence_abort', (tester) async {
    scm.status = statusView(
      ahead: 1,
      operation: const GitOperationView.revert(),
    );
    await open(tester, phone: true);
    await tap(tester, 'Abort');
    expect(scm.calls(#gitSequence), isEmpty);
    await tester.tap(find.widgetWithText(FilledButton, 'Abort'));
    await tester.pumpAndSettle();
    expect(scm.calls(#gitSequence).single[#action], 'abort');
  });

  testWidgets('phone_confirms_before_pick', (tester) async {
    scm.commits = [
      commitView('abcdef12345', short: 'abcdef1', subject: 'Fix file'),
    ];
    scm.session.reply<PickOutcomeView>(
      #gitCherryPick,
      (_) => const PickOutcomeView.done(head: ''),
    );
    await open(tester, phone: true);
    final menu = find.byType(PopupMenuButton<bool>);
    await tester.ensureVisible(menu);
    await tester.tap(menu);
    await tester.pumpAndSettle();
    await tap(tester, 'Cherry-pick');
    expect(scm.calls(#gitCherryPick), isEmpty);
    await tap(tester, 'Cherry-pick');
    expect(scm.calls(#gitCherryPick).single[#commits], ['abcdef12345']);
  });

  testWidgets('commit_progress_and_message_follow_job', (tester) async {
    scm.status = statusView(
      ahead: 1,
      entries: [entryView('file.rs', 'M', '.')],
    );
    scm.session
      ..reply<JobStartedView>(#gitCommit, (_) => const JobStartedView(job: 1))
      ..reply<GitJobView>(
        #gitJob,
        (_) => const GitJobView(
          root: '/repo',
          running: false,
          kind: 'commit',
          outcome: JobOutcomeView.commit(
            commit: JobCommitView(hash: '', short: '', subject: 'Save file'),
          ),
        ),
      );
    await open(tester);
    await tester.enterText(find.byType(TextField), 'Save file');
    await tester.pump();
    await tap(tester, 'Commit');
    expect(find.text('Committing…'), findsOneWidget);
    scm.emit('git_job', '/repo', job: 1);
    await tester.pumpAndSettle();
    expect(find.text('Committing…'), findsNothing);
    expect(
      tester.widget<TextField>(find.byType(TextField)).controller!.text,
      '',
    );
  });
  testWidgets('push_without_upstream_publishes_to_origin', (tester) async {
    scm.status = statusView();
    scm.branches = const GitBranchesView(
      local: [LocalBranchView(name: 'feature')],
      remote: [],
    );
    await open(tester);
    await tap(tester, 'Publish to origin');
    expect(scm.calls(#gitPush), hasLength(1));
  });
}
