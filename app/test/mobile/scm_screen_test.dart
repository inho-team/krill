import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/mobile/changes_screen.dart';
import 'package:krill_app/editor/mobile/diff_screen.dart';
import 'package:krill_app/mobile/chat_screen.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/scm/git_log_view.dart';
import 'package:krill_app/scm/scm_panel.dart';
import 'package:material_ui/material_ui.dart';

import '../editor/mobile/changes_screen_test.dart'
    show makeTestFleet, origin, status, stubScmReads, testApp, testFleet;
import '../editor/mobile/fake_editor_daemon.dart';

void main() {
  late FakeEditorDaemon daemon;
  late Map<String, Object> repo;

  setUp(() {
    const term = TermInfo(
      id: 5,
      label: 'Session',
      agent: 'claude',
      cwd: '/workspace/subfolder',
    );
    daemon = FakeEditorDaemon(termsById: {term.id: term});
    repo = status([
      {'path': 'src/code.rs', 'index': 'M', 'worktree': '.'},
    ])..['ahead'] = 1;
    stubScmReads(daemon);
    daemon.replies['git.status'] = (_) => {...repo};
    daemon.replies['git.diff'] = (_) => {'text': '', 'binary': true};
    daemon.replies['git.branches'] = (_) => {
      'local': [
        {'name': 'main'},
      ],
      'remote': [],
    };
    daemon.replies['git.log'] = (_) => {
      'commits': [
        {
          'hash': 'hash-1',
          'short': 'abc1',
          'subject': 'Initial commit',
          'author': 'Kim',
          'time': 1760000000,
        },
      ],
    };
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
    Future<void> confirm(String method, String label) async {
      expect(find.byType(AlertDialog), findsOneWidget);
      expect(calls(method), isEmpty);
      await tap(tester, find.widgetWithText(FilledButton, label));
      expect(calls(method).single['request_id'], isNotEmpty);
    }

    daemon.replies['git.cherry_pick'] = (_) => {'kind': 'done'};
    daemon.replies['git.revert'] = (_) => {'kind': 'done'};
    daemon.replies['git.sequence'] = (_) {
      repo.remove('operation');
      return {'kind': 'done'};
    };
    daemon.replies['git.push'] = (_) => {'job': 1};
    await openChangesMenu(tester);

    await tap(tester, find.text('Branch'));
    await tap(tester, find.text('main'));
    await confirm('git.checkout', 'Switch branch');

    await tap(tester, find.text('Open history'));
    await tester.longPress(find.text('Initial commit'));
    await tester.pumpAndSettle();
    await tap(tester, find.text('Cherry-pick'));
    await confirm('git.cherry_pick', 'Cherry-pick');
    await tap(tester, find.text('Revert'));
    await confirm('git.revert', 'Revert');
    await tester.pageBack();
    await tester.pumpAndSettle();

    repo['operation'] = 'revert';
    daemon.emitReconnected();
    await tester.pumpAndSettle();
    await tap(tester, find.text('Abort'));
    await confirm('git.sequence', 'Abort');
    expect(calls('git.sequence').single['action'], 'abort');

    await tap(tester, find.text('Push ↑1'));
    await confirm('git.push', 'Push');
  });

  testWidgets('history_opens_git_log_view', (tester) async {
    daemon.replies['git.cherry_pick'] = (_) {
      repo['operation'] = 'cherry_pick';
      return {
        'kind': 'conflict',
        'files': ['src/code.rs'],
      };
    };
    await openChangesMenu(tester);
    await tap(tester, find.text('Open history'));
    final history = tester.widget<GitLogView>(find.byType(GitLogView));
    expect(history.phone, isTrue);
    expect(find.text('History · workspace'), findsOneWidget);
    expect(calls('git.log').where((call) => call['limit'] == 50), hasLength(1));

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
    replacement.replies['git.status'] = (_) => status([
      {'path': 'new.rs', 'index': '.', 'worktree': 'M'},
    ]);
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
    expect(calls('git.status'), hasLength(2));

    await tester.pageBack();
    await tester.pumpAndSettle();
    expect(closed, isTrue);
    expect(find.byType(ChatScreen), findsOneWidget);
    daemon.emitReconnected();
    await tester.pumpAndSettle();
    expect(calls('git.status'), hasLength(2));
  });
}
