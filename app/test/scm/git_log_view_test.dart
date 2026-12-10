import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/desktop/tab_row.dart';
import 'package:krill_app/editor/desktop/editor_tabs.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/scm/git_log_view.dart';
import 'package:krill_app/scm/scm_model.dart';
import 'package:krill_app/widgets/patch_view.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_rpc.dart';

JsonObject commit(int index) => {
  'hash': 'hash-$index',
  'short': 'abc$index',
  'subject': 'Commit $index',
  'author': 'Kim',
  'time': 1760000000,
  'parents': <String>[],
};

void main() {
  late FakeRpc rpc;
  late JsonObject status;

  setUp(() {
    rpc = FakeRpc();
    status = {
      'root': '/repo',
      'branch': 'feature',
      'ahead': 0,
      'behind': 0,
      'entries': [],
    };
    rpc.reply('git.status', (_) => status);
    rpc.reply('git.pr', (_) => {'pr': null});
    rpc.reply('git.branches', (_) => {'local': [], 'remote': []});
    rpc.reply('git.log', (args) {
      final skip = args['skip'] as int? ?? 0;
      final limit = args['limit'] as int;
      return {
        'commits': [
          for (var i = skip; i < skip + limit && i < 52; i++) commit(i),
        ],
      };
    });
    rpc.reply(
      'git.show_commit',
      (_) => {
        'commit': commit(0),
        'body': 'Commit message body',
        'patch':
            'diff --git a/한글.txt b/한글.txt\n--- a/한글.txt\n+++ b/한글.txt\n'
            '@@ -1 +1 @@\n-old\n+new\n',
        'truncated': false,
      },
    );
    rpc.reply('git.cherry_pick', (_) => {'kind': 'done'});
    rpc.reply('git.revert', (_) => {'kind': 'done'});
  });

  tearDown(() => rpc.events.close());

  List<JsonObject> calls(String method) => [
    for (final (name, params) in rpc.calls)
      if (name == method) params,
  ];

  Future<void> open(
    WidgetTester tester, {
    bool phone = false,
    VoidCallback? onConflict,
  }) async {
    final model = ScmModel(
      call: rpc.call,
      raw: rpc.events.stream,
      path: '/repo',
    );
    addTearDown(model.dispose);
    await tester.pumpWidget(
      KrillApp(
        home: Scaffold(
          body: GitLogView(
            call: rpc.call,
            raw: rpc.events.stream,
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
      for (final call in calls('git.log'))
        if (call['limit'] == 50) call['skip'],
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
    expect(calls('git.revert').single['commits'], [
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
    expect(calls('git.cherry_pick'), isEmpty);
    await tap(tester, find.widgetWithText(FilledButton, 'Cherry-pick'));
    expect(calls('git.cherry_pick').single['commits'], ['hash-0']);
    expect(calls('git.cherry_pick').single['request_id'], isNotEmpty);
  });

  testWidgets('conflict_outcome_opens_scm', (tester) async {
    var conflicts = 0;
    rpc.reply(
      'git.cherry_pick',
      (_) => {
        'kind': 'conflict',
        'files': ['a'],
      },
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
    expect(calls('git.show_commit').single['commit'], 'hash-0');
    expect(find.text('Commit message body'), findsOneWidget);
    final patch = tester.widget<PatchView>(find.byType(PatchView));
    expect(patch.wrap, isTrue);
    expect(find.textContaining('한글.txt'), findsWidgets);
  });

  testWidgets('disabled_during_operation', (tester) async {
    status['operation'] = 'cherry_pick';
    await open(tester);
    await tap(tester, find.text('Commit 0'));
    expect(enabled(tester, 'Cherry-pick'), isFalse);
    expect(enabled(tester, 'Revert'), isFalse);
  });

  testWidgets('refreshes_matching_root_until_closed', (tester) async {
    await open(tester);
    int pageLoads() =>
        calls('git.log').where((call) => call['limit'] == 50).length;
    rpc.events.add({'type': 'git_changed', 'root': '/other'});
    await tester.pumpAndSettle();
    expect(pageLoads(), 1);
    rpc.events.add({'type': 'git_changed', 'root': '/repo'});
    await tester.pumpAndSettle();
    expect(pageLoads(), 2);
    await tester.pumpWidget(const SizedBox());
    rpc.events.add({'type': 'git_changed', 'root': '/repo'});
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
