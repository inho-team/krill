import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/desktop/fuzzy.dart';
import 'package:krill_app/desktop/goto_picker.dart';
import 'package:krill_app/desktop/palette.dart';
import 'package:krill_app/desktop/shell.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/terminal/terminal_pane.dart';

import 'desktop_fixture.dart';

void main() {
  testWidgets('shortcut_opens_palette_and_escape_closes', (tester) async {
    await _shell(tester);
    await tester.tap(find.byType(TerminalPane));
    await tester.pump();
    await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyP);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
    await tester.pump();
    expect(find.byType(CommandPalette), findsOneWidget);
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pump();
    expect(find.byType(CommandPalette), findsNothing);
  });

  testWidgets('ctrl_shift_p_opens_palette_on_linux', (tester) async {
    await _shell(tester, platform: TargetPlatform.linux);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyP);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
    await tester.pump();
    expect(find.byType(CommandPalette), findsNothing);

    await tester.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyP);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
    await tester.pump();
    expect(find.byType(CommandPalette), findsOneWidget);
  });

  testWidgets('ctrl_letters_still_reach_terminal', (tester) async {
    final machine = await _shell(tester);
    await tester.tap(find.byType(TerminalPane));
    await tester.pump();
    await tester.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyC);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
    expect(machine.inputs, [
      [3],
    ]);
    expect(find.byType(CommandPalette), findsNothing);
  });

  testWidgets('palette_shortcut_repeat_is_consumed_without_reopening', (
    tester,
  ) async {
    final machine = await _shell(tester, platform: TargetPlatform.linux);
    await tester.tap(find.byType(TerminalPane));
    await tester.pump();

    await tester.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
    await tester.sendKeyDownEvent(LogicalKeyboardKey.keyP);
    await tester.pumpAndSettle();
    expect(find.byType(CommandPalette), findsOneWidget);

    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.byType(CommandPalette), findsNothing);
    expect(await tester.sendKeyRepeatEvent(LogicalKeyboardKey.keyP), isTrue);
    await tester.pumpAndSettle();
    expect(find.byType(CommandPalette), findsNothing);
    expect(machine.inputs, isEmpty);

    await tester.sendKeyUpEvent(LogicalKeyboardKey.keyP);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
  });

  testWidgets('goto_lists_blocked_first', (tester) async {
    await tester.pumpWidget(
      KrillApp(
        home: GoToPicker(
          destinations: [
            GoToDestination(
              spaceId: 'quiet',
              space: 'Quiet',
              title: 'Quiet shell',
              status: AgentStatus.idle,
              onSelect: () {},
            ),
            GoToDestination(
              spaceId: 'busy',
              space: 'Busy',
              title: 'Done task',
              status: AgentStatus.done,
              onSelect: () {},
            ),
            GoToDestination(
              spaceId: 'busy',
              space: 'Busy',
              title: 'Blocked task',
              status: AgentStatus.blocked,
              onSelect: () {},
            ),
          ],
          onClose: () {},
          onNewSpace: () {},
        ),
      ),
    );
    await tester.pump();
    final blocked = tester.getTopLeft(find.text('Blocked task')).dy;
    expect(blocked, lessThan(tester.getTopLeft(find.text('Done task')).dy));
    expect(blocked, lessThan(tester.getTopLeft(find.text('Quiet shell')).dy));
  });

  testWidgets('no_results_is_empty_state', (tester) async {
    await tester.pumpWidget(
      KrillApp(
        home: CommandPalette(
          entries: [
            PaletteEntry(
              group: PaletteGroup.app,
              title: 'Go to…',
              action: () {},
            ),
          ],
          onClose: () {},
        ),
      ),
    );
    await tester.enterText(find.byType(EditableText), 'qzxqzx');
    await tester.pump();
    expect(
      find.text('No matching command. Find tabs, spaces and agents in Go to…'),
      findsOneWidget,
    );
    expect(find.text('Go to…'), findsNothing);
  });

  test('fuzzy_scores_prefix_higher', () {
    expect(score('ReV', 'Review'), greaterThan(score('ReV', 'Code Review')!));
    expect(score('한글', '한글 입력'), greaterThan(score('한글', '한 번 글 써요')!));
    expect(score('xzz', 'Review'), isNull);
  });
}

Future<FakeDesktopMachine> _shell(
  WidgetTester tester, {
  TargetPlatform platform = TargetPlatform.macOS,
}) async {
  debugDefaultTargetPlatformOverride = platform;
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = const Size(1280, 800);
  final machine = FakeDesktopMachine();
  addTearDown(() => debugDefaultTargetPlatformOverride = null);
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(machine.dispose);
  await tester.pumpWidget(KrillApp(home: DesktopShell(machine: machine)));
  await tester.pump();
  return machine;
}
