import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/desktop/side_panel.dart';
import 'package:krill_app/desktop/tab_row.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/scm/scm_model.dart';
import 'package:krill_app/scm/scm_panel.dart';

import 'package:material_ui/material_ui.dart';

import '../support/fake_rpc.dart';

void main() {
  late FakeRpc rpc;
  late JsonObject status;

  setUp(() {
    rpc = FakeRpc();
    status = {
      'root': '/repo',
      'branch': 'feature',
      'ahead': 1,
      'behind': 0,
      'entries': <JsonObject>[],
    };
    rpc.reply('git.status', (_) => status);
    rpc.reply('git.log', (_) => {'commits': []});
    rpc.reply('git.pr', (_) => {'pr': null});
    rpc.reply(
      'git.branches',
      (_) => {
        'local': [
          {'name': 'other', 'worktree': '/other'},
        ],
        'remote': [],
      },
    );
    rpc.reply('git.sequence', (_) => {});
    rpc.reply('git.push', (_) => {'job': 1});
  });

  tearDown(() => rpc.events.close());

  Future<void> open(WidgetTester tester, {bool phone = false}) async {
    final model = ScmModel(
      call: rpc.call,
      raw: rpc.events.stream,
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

  List<JsonObject> calls(String method) => [
    for (final (name, params) in rpc.calls)
      if (name == method) params,
  ];

  testWidgets('checkbox_stages_and_unstages', (tester) async {
    status['entries'] = [
      {'path': 'file.rs', 'index': '.', 'worktree': 'M'},
    ];
    rpc.reply('git.stage', (_) {
      status['entries'] = [
        {'path': 'file.rs', 'index': 'M', 'worktree': '.'},
      ];
      return {};
    });
    rpc.reply('git.unstage', (_) => {});
    await open(tester);
    await tester.tap(find.byType(Checkbox));
    await tester.pumpAndSettle();
    expect(calls('git.stage').single['files'], ['file.rs']);
    expect(tester.widget<Checkbox>(find.byType(Checkbox)).value, isTrue);
    await tester.tap(find.byType(Checkbox));
    await tester.pumpAndSettle();
    expect(calls('git.unstage').single['files'], ['file.rs']);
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
    status['entries'] = [
      {'path': 'file.rs', 'index': 'M', 'worktree': '.'},
    ];
    rpc.events.add({'type': 'git_changed', 'root': '/repo'});
    await tester.pumpAndSettle();
    expect(enabled(), isTrue);
  });

  testWidgets('operation_banner_actions_call_sequence', (tester) async {
    status['operation'] = 'cherry_pick';
    await open(tester);
    for (final action in ['Continue', 'Skip', 'Abort']) {
      await tap(tester, action);
    }
    expect(calls('git.sequence').map((p) => p['action']), [
      'continue',
      'skip',
      'abort',
    ]);
  });

  testWidgets('merge_banner_has_no_actions', (tester) async {
    status['operation'] = 'merge';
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
    rpc.reply(
      'git.pr',
      (_) => {
        'pr': {
          'number': 41,
          'state': 'OPEN',
          'url': 'https://example.com/pull/41',
        },
      },
    );
    await open(tester);
    expect(find.text('PR #41 · Open'), findsOneWidget);
    expect(find.text('Create PR'), findsNothing);
  });

  testWidgets('branch_not_pushed_offers_push', (tester) async {
    rpc.reply(
      'git.pr_create',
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
    expect(calls('git.push'), hasLength(1));
  });

  testWidgets('panel_close_disposes_model', (tester) async {
    await tester.pumpWidget(
      KrillApp(
        home: SidePanel(
          kind: DesktopPanelKind.changes,
          space: const Space(id: 'repo', name: 'Repo', path: '/repo'),
          call: rpc.call,
          rawEvents: rpc.events.stream,
          onClose: () {},
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(rpc.events.hasListener, isTrue);
    await tester.pumpWidget(const SizedBox());
    expect(rpc.events.hasListener, isFalse);
  });

  testWidgets('phone_confirms_before_push', (tester) async {
    await open(tester, phone: true);
    await tap(tester, 'Push ↑1');
    expect(calls('git.push'), isEmpty);
    await tap(tester, 'Cancel');
    expect(calls('git.push'), isEmpty);
    await tap(tester, 'Push ↑1');
    await tap(tester, 'Push');
    expect(calls('git.push'), hasLength(1));
  });
  testWidgets('phone_confirms_before_checkout', (tester) async {
    rpc.reply(
      'git.branches',
      (_) => {
        'local': [
          {'name': 'main'},
        ],
        'remote': [],
      },
    );
    rpc.reply('git.checkout', (_) => {});
    await open(tester, phone: true);
    await tap(tester, 'Branch');
    await tap(tester, 'main');
    expect(calls('git.checkout'), isEmpty);
    await tap(tester, 'Switch branch');
    expect(calls('git.checkout').single['branch'], 'main');
  });

  testWidgets('phone_confirms_before_sequence_abort', (tester) async {
    status['operation'] = 'revert';
    await open(tester, phone: true);
    await tap(tester, 'Abort');
    expect(calls('git.sequence'), isEmpty);
    await tester.tap(find.widgetWithText(FilledButton, 'Abort'));
    await tester.pumpAndSettle();
    expect(calls('git.sequence').single['action'], 'abort');
  });

  testWidgets('phone_confirms_before_pick', (tester) async {
    rpc.reply(
      'git.log',
      (_) => {
        'commits': [
          {
            'hash': 'abcdef12345',
            'short': 'abcdef1',
            'subject': 'Fix file',
            'author': 'Kim',
            'time': 0,
          },
        ],
      },
    );
    rpc.reply('git.cherry_pick', (_) => {});
    await open(tester, phone: true);
    final menu = find.byType(PopupMenuButton<bool>);
    await tester.ensureVisible(menu);
    await tester.tap(menu);
    await tester.pumpAndSettle();
    await tap(tester, 'Cherry-pick');
    expect(calls('git.cherry_pick'), isEmpty);
    await tap(tester, 'Cherry-pick');
    expect(calls('git.cherry_pick').single['commits'], ['abcdef12345']);
  });

  testWidgets('commit_progress_and_message_follow_job', (tester) async {
    status['entries'] = [
      {'path': 'file.rs', 'index': 'M', 'worktree': '.'},
    ];
    rpc.reply('git.commit', (_) => {'job': 1});
    rpc.reply(
      'git.job',
      (_) => {
        'root': '/repo',
        'kind': 'commit',
        'running': false,
        'outcome': {
          'kind': 'commit',
          'commit': {'subject': 'Save file'},
        },
      },
    );
    await open(tester);
    await tester.enterText(find.byType(TextField), 'Save file');
    await tester.pump();
    await tap(tester, 'Commit');
    expect(find.text('Committing…'), findsOneWidget);
    rpc.events.add({'type': 'git_job', 'root': '/repo', 'job': 1});
    await tester.pumpAndSettle();
    expect(find.text('Committing…'), findsNothing);
    expect(
      tester.widget<TextField>(find.byType(TextField)).controller!.text,
      '',
    );
  });
  testWidgets('push_without_upstream_publishes_to_origin', (tester) async {
    status['ahead'] = 0;
    rpc.reply(
      'git.branches',
      (_) => {
        'local': [
          {'name': 'feature', 'upstream': null},
        ],
        'remote': [],
      },
    );
    await open(tester);
    await tap(tester, 'Publish to origin');
    expect(calls('git.push'), hasLength(1));
  });
}
