import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/desktop/tab_row.dart';
import 'package:krill_app/editor/desktop/editor_tabs.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/scm/git_log_view.dart';
import 'package:krill_app/scm/scm_model.dart';
import 'package:krill_app/src/rust/api/git/views.dart' hide GitLogView;
import 'package:krill_app/src/rust/api/git/views.dart' as views show GitLogView;
import 'package:krill_app/widgets/patch_view.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_scm.dart';

GitCommitView commit(int index) => commitView(
  'hash-$index',
  short: 'abc$index',
  subject: 'Commit $index',
  time: 1760000000,
);

void main() {
  late FakeScm scm;

  setUp(() {
    scm = FakeScm();
    scm.session
      ..reply<views.GitLogView>(#gitLog, (call) {
        final skip = call.namedArguments[#skip] as int;
        final limit = call.namedArguments[#limit] as int;
        return views.GitLogView(
          commits: [
            for (var i = skip; i < skip + limit && i < 52; i++) commit(i),
          ],
        );
      })
      ..reply<GitShowView>(
        #gitShowCommit,
        (_) => GitShowView(
          commit: commit(0),
          body: 'Commit message body',
          patch:
              'diff --git a/한글.txt b/한글.txt\n--- a/한글.txt\n+++ b/한글.txt\n'
              '@@ -1 +1 @@\n-old\n+new\n',
          truncated: false,
        ),
      )
      ..reply<PickOutcomeView>(
        #gitCherryPick,
        (_) => const PickOutcomeView.done(head: ''),
      )
      ..reply<PickOutcomeView>(
        #gitRevert,
        (_) => const PickOutcomeView.done(head: ''),
      );
  });

  tearDown(() => scm.dispose());

  Future<void> open(
    WidgetTester tester, {
    bool phone = false,
    VoidCallback? onConflict,
  }) async {
    final model = ScmModel(
      rpc: scm.rpc,
      events: scm.events.stream,
      path: '/repo',
    );
    addTearDown(model.dispose);
    await tester.pumpWidget(
      KrillApp(
        home: Scaffold(
          body: GitLogView(
            rpc: scm.rpc,
            events: scm.events.stream,
            path: '/repo',
            model: model,
            phone: phone,
            onConflict: onConflict,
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

  bool enabled(WidgetTester tester, String label) =>
      tester
          .widget<TextButton>(find.widgetWithText(TextButton, label))
          .onPressed !=
      null;

  testWidgets('pages_by_50_with_skip', (tester) async {
    await open(tester);
    List<Object?> skips() => [
      for (final call in scm.calls(#gitLog))
        if (call[#limit] == 50) call[#skip],
    ];
    expect(skips(), [0]);
    await tester.scrollUntilVisible(find.text('Commit 51'), 350);
    expect(skips(), [0, 50]);
  });

  testWidgets('select_range_enables_pick_and_revert', (tester) async {
    await open(tester);
    expect(enabled(tester, 'Cherry-pick'), isFalse);
    await tap(tester, find.text('Commit 0'));
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
    await tap(tester, find.text('Commit 2'));
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
    expect(enabled(tester, 'Cherry-pick'), isTrue);
    expect(enabled(tester, 'Revert'), isTrue);
    await tap(tester, find.text('Revert'));
    await tap(tester, find.widgetWithText(FilledButton, 'Revert'));
    expect(scm.calls(#gitRevert).single[#commits], [
      'hash-0',
      'hash-1',
      'hash-2',
    ]);
  });

  testWidgets('pick_requires_confirmation_with_branch_name', (tester) async {
    await open(tester, phone: true);
    await tester.longPress(find.text('Commit 0'));
    await tester.pumpAndSettle();
    await tap(tester, find.text('Cherry-pick'));
    expect(find.textContaining('feature'), findsOneWidget);
    expect(scm.calls(#gitCherryPick), isEmpty);
    await tap(tester, find.widgetWithText(FilledButton, 'Cherry-pick'));
    expect(scm.calls(#gitCherryPick).single[#commits], ['hash-0']);
    expect(scm.calls(#gitCherryPick).single[#requestId], isNotEmpty);
  });

  testWidgets('conflict_outcome_opens_scm', (tester) async {
    var conflicts = 0;
    scm.session.reply<PickOutcomeView>(
      #gitCherryPick,
      (_) => const PickOutcomeView.conflict(files: ['a']),
    );
    await open(tester, onConflict: () => conflicts++);
    await tap(tester, find.text('Commit 0'));
    await tap(tester, find.text('Cherry-pick'));
    await tap(tester, find.widgetWithText(FilledButton, 'Cherry-pick'));
    expect(conflicts, 1);
  });

  testWidgets('show_commit_renders_patch_files', (tester) async {
    await open(tester, phone: true);
    await tap(tester, find.text('Commit 0'));
    expect(scm.calls(#gitShowCommit).single[#commit], 'hash-0');
    expect(find.text('Commit message body'), findsOneWidget);
    final patch = tester.widget<PatchView>(find.byType(PatchView));
    expect(patch.wrap, isTrue);
    expect(find.textContaining('한글.txt'), findsWidgets);
  });

  testWidgets('disabled_during_operation', (tester) async {
    scm.status = statusView(operation: const GitOperationView.cherryPick());
    await open(tester);
    await tap(tester, find.text('Commit 0'));
    expect(enabled(tester, 'Cherry-pick'), isFalse);
    expect(enabled(tester, 'Revert'), isFalse);
  });

  testWidgets('refreshes_matching_root_until_closed', (tester) async {
    await open(tester);
    int pageLoads() =>
        scm.calls(#gitLog).where((call) => call[#limit] == 50).length;
    scm.emit('git_changed', '/other');
    await tester.pumpAndSettle();
    expect(pageLoads(), 1);
    scm.emit('git_changed', '/repo');
    await tester.pumpAndSettle();
    expect(pageLoads(), 2);
    await tester.pumpWidget(const SizedBox());
    scm.emit('git_changed', '/repo');
    await tester.pumpAndSettle();
    expect(pageLoads(), 2);
  });

  testWidgets('git_log_tab_shows_folder_title', (tester) async {
    await tester.pumpWidget(
      KrillApp(
        home: Scaffold(
          body: DesktopTabRow(
            tabs: const [],
            terms: const {},
            active: null,
            activeEditor: 'log',
            editorTabs: [EditorTab('log', const GitLogTab('/worktrees/repo'))],
            onSelect: (_) {},
            onRename: (_) {},
            onClose: (_) {},
            onReorder: (_, _) {},
          ),
        ),
      ),
    );
    expect(find.text('History · repo'), findsOneWidget);
  });

  test('git_log_tab_identity_per_root', () {
    expect(
      const GitLogTab('/repo').identity,
      const GitLogTab('/repo').identity,
    );
    expect(
      const GitLogTab('/repo').identity,
      isNot(const GitLogTab('/worktree').identity),
    );
    expect(
      const GitLogTab('/repo').identity,
      isNot(const FileTab('/repo').identity),
    );
  });
}
