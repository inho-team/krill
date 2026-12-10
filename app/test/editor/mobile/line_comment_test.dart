import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/comments.dart';
import 'package:krill_app/editor/mobile/inline_diff.dart';
import 'package:krill_app/editor/mobile/line_comment.dart';
import 'package:krill_app/editor/mobile/line_comment_sheet.dart';
import 'package:krill_app/editor/unified_diff.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:material_ui/material_ui.dart';

import 'changes_screen_test.dart' show origin, testApp, testFleet;
import 'diff_screen_test.dart' show diffDaemon, mountDiff;
import 'fake_editor_daemon.dart';

const _term = TermInfo(
  id: 5,
  label: 'Origin agent',
  agent: 'claude',
  cwd: '/r/Workspace',
);
const _origin = SessionRef(machineId: 'host', term: _term, space: 'Workspace');

Future<void> _sheet(
  WidgetTester tester,
  FakeEditorDaemon daemon, {
  TermInfo target = _term,
  String? text,
}) async {
  final ref = SessionRef(machineId: 'host', term: target, space: 'Workspace');
  await tester.pumpWidget(
    testApp(
      Scaffold(
        body: Builder(
          builder: (context) => TextButton(
            onPressed: () => showModalBottomSheet<bool>(
              context: context,
              isScrollControlled: true,
              builder: (_) => LineCommentSheet(
                relPath: 'src/code.rs',
                anchor: const WorkTreeLines(12, 12),
                targets: [ref],
                defaultTarget: ref,
                call: daemon.call,
              ),
            ),
            child: const Text('Open fixture'),
          ),
        ),
      ),
    ),
  );
  await tester.tap(find.text('Open fixture'));
  await tester.pumpAndSettle();
  if (text != null) await tester.enterText(find.byType(TextField), text);
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('gutter_tap_on_worktree_line_uses_its_number', (tester) async {
    final daemon = FakeEditorDaemon(termsById: {5: _term});
    daemon.replies.addAll(
      diffDaemon(text: List.filled(12, 'line').join('\n')).replies,
    );
    daemon.replies['git.diff'] = (_) => {
      'text': '@@ -11,0 +12 @@\n+line\n',
      'truncated': true,
    };
    await mountDiff(tester, daemon);
    await tester.tap(find.text('12'));
    await tester.pumpAndSettle();
    expect(find.text('Send a comment'), findsOneWidget);
    expect(
      commentFor('src/code.rs', const WorkTreeLines(12, 12), 'Note').startLine,
      12,
    );
    expect(
      commentFor('src/code.rs', const WorkTreeLines(12, 12), 'Note').body,
      'Note',
    );
  });

  test('removed_line_comment_anchors_to_worktree_line', () {
    const rows = [
      CodeRow(PatchLineKind.removed, 10, null, 'old ten'),
      CodeRow(PatchLineKind.removed, 11, null, 'old eleven'),
      CodeRow(PatchLineKind.context, 12, 10, 'remaining'),
    ];
    final range = commentRangeForRows(
      rows,
      0,
      newLineCount: 10,
      newTextAt: (_) => null,
    );
    expect(range.canExtend(10, 10, above: false), isTrue);
    final result = commentFor('src/code.rs', range.anchor(10, 11), 'Why?');
    expect(result.startLine, 10);
    expect(result.endLine, 10);
    expect(
      result.body,
      'Removed lines (old 10-11):\nold ten\nold eleven\n\nWhy?',
    );
  });

  test('removed_at_end_of_file_anchors_to_last_line', () {
    final range = commentRangeForRows(
      const [CodeRow(PatchLineKind.removed, 6, null, 'removed')],
      0,
      newLineCount: 5,
      newTextAt: (_) => null,
    );
    expect(commentFor('src/code.rs', range.anchor(6, 6), 'Why?').startLine, 5);
  });

  test('range_extends_within_kind_max_50', () {
    final rows = [
      const CodeRow(PatchLineKind.added, null, 1, 'new'),
      for (var line = 1; line <= 60; line++)
        CodeRow(PatchLineKind.removed, line, null, 'old'),
    ];
    final range = commentRangeForRows(
      rows,
      1,
      newLineCount: 1,
      newTextAt: (_) => null,
    );
    expect(range.canExtend(1, 1, above: true), isFalse);
    expect(range.canExtend(1, 49, above: false), isTrue);
    expect(range.canExtend(1, 50, above: false), isFalse);
  });

  testWidgets('send_uses_paste_then_enter_with_formatted_text', (tester) async {
    final daemon = FakeEditorDaemon();
    addTearDown(daemon.dispose);
    await _sheet(tester, daemon, text: '한글');
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();
    expect(daemon.calls.map((call) => call.$1), ['send', 'send']);
    expect(daemon.calls.map((call) => call.$2['id']), [5, 5]);
    expect(
      daemon.calls.map(
        (call) => utf8.decode(base64Decode(call.$2['bytes_b64'] as String)),
      ),
      [
        '\x1b[200~${formatLineComment(const LineComment('src/code.rs', 12, 12, '한글'))}\x1b[201~',
        '\r',
      ],
    );
  });

  testWidgets('default_target_is_origin_and_only_same_space_agents_listed', (
    tester,
  ) async {
    final daemon = FakeEditorDaemon(
      termsById: {
        2: const TermInfo(
          id: 2,
          label: 'Peer agent',
          agent: 'codex',
          cwd: '/r/Workspace',
        ),
        4: const TermInfo(
          id: 4,
          label: 'Outside agent',
          agent: 'codex',
          cwd: '/r/Other',
        ),
        5: _term,
        6: const TermInfo(id: 6, label: 'Shell', cwd: '/r/Workspace'),
      },
    );
    final fleet = await testFleet(daemon);
    final targets = commentTargets(fleet, _origin);
    expect(targets.map((item) => item.term.id), [2, 5]);
    await tester.pumpWidget(
      testApp(
        Scaffold(
          body: LineCommentSheet(
            relPath: 'src/code.rs',
            anchor: const WorkTreeLines(1, 1),
            targets: targets,
            defaultTarget: origin,
            call: daemon.call,
          ),
        ),
      ),
    );
    expect(
      tester
          .widget<DropdownButton<SessionKey>>(
            find.byType(DropdownButton<SessionKey>),
          )
          .value,
      _origin.key,
    );
  });

  testWidgets('send_disabled_when_empty_or_target_exited', (tester) async {
    final daemon = FakeEditorDaemon();
    addTearDown(daemon.dispose);
    await _sheet(tester, daemon);
    expect(
      tester
          .widget<FilledButton>(find.widgetWithText(FilledButton, 'Send'))
          .onPressed,
      isNull,
    );
    await tester.pumpWidget(const SizedBox());
    await _sheet(
      tester,
      daemon,
      text: 'Note',
      target: const TermInfo(id: 5, agent: 'claude', state: TermState.exited),
    );
    expect(
      tester
          .widget<FilledButton>(find.widgetWithText(FilledButton, 'Send'))
          .onPressed,
      isNull,
    );
  });

  testWidgets('blocked_target_asks_before_sending', (tester) async {
    final daemon = FakeEditorDaemon();
    addTearDown(daemon.dispose);
    await _sheet(
      tester,
      daemon,
      text: 'Note',
      target: const TermInfo(
        id: 5,
        agent: 'claude',
        status: AgentStatus.blocked,
      ),
    );
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();
    expect(
      find.text('This agent is waiting for a response. Send anyway?'),
      findsOneWidget,
    );
    expect(daemon.calls, isEmpty);
    await tester.tap(find.text('Send anyway'));
    await tester.pumpAndSettle();
    expect(daemon.calls, hasLength(2));
  });

  testWidgets('retry_after_paste_does_not_send_duplicate_text', (tester) async {
    final daemon = FakeEditorDaemon();
    addTearDown(daemon.dispose);
    daemon.replies['send'] = (_) {
      if (daemon.calls.length == 2) {
        throw const RpcFailure(-32004, 'unavailable');
      }
      return {};
    };
    await _sheet(tester, daemon, text: 'Note');
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();
    expect(find.text('Could not send the comment. Try again.'), findsOneWidget);
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();
    final bytes = daemon.calls.map(
      (call) => utf8.decode(base64Decode(call.$2['bytes_b64'] as String)),
    );
    expect(bytes.first, startsWith('\x1b[200~'));
    expect(bytes.skip(1), ['\r', '\r']);
  });

  testWidgets('failure_keeps_text_and_shows_error', (tester) async {
    final daemon = FakeEditorDaemon();
    addTearDown(daemon.dispose);
    daemon.replies['send'] = (_) =>
        throw const RpcFailure(-32004, 'unavailable');
    await _sheet(tester, daemon, text: 'Note');
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();
    expect(find.text('Note'), findsOneWidget);
    expect(find.text('Could not send the comment. Try again.'), findsOneWidget);
  });
}
