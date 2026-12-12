import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/desktop/machine_switcher.dart';
import 'package:krill_app/desktop/palette.dart';
import 'package:krill_app/desktop/rail.dart';
import 'package:krill_app/desktop/shell.dart';
import 'package:krill_app/desktop/sidebar.dart';
import 'package:krill_app/desktop/tab_row.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/platform/window_chrome.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:krill_app/src/rust/api/watch.dart';
import 'package:krill_app/src/rust/frb_generated.dart';
import 'package:krill_app/terminal/terminal_pane.dart';
import 'package:material_ui/material_ui.dart';
import 'package:xterm_plus/xterm_plus.dart'
    show CellOffset, TerminalView, TerminalViewState;

import '../desktop/desktop_fixture.dart';
import '../support/fake_machine_watch.dart';

const _local = MachineInfo(
  id: 'local',
  name: 'this_computer',
  kind: MachineKind.local,
  addresses: [],
);
const _remote = MachineInfo(
  id: 'remote',
  name: 'Mac mini',
  kind: MachineKind.remote,
  addresses: [],
);

void main() {
  testWidgets('windows_first_run_shows_add_machine', (tester) async {
    _windows();
    final bridge = _RemoteBridge();
    RustLib.initMock(api: bridge);
    addTearDown(RustLib.dispose);
    await tester.pumpWidget(const KrillApp(home: DesktopHome()));
    await tester.pumpAndSettle();

    expect(tester.takeException(), isNull);
    expect(bridge.connections, isEmpty);
    expect(find.byType(DesktopShell), findsNothing);
    expect(find.text('Add machine'), findsWidgets);
    expect(find.text('Pairing URI'), findsOneWidget);

    final fields = find.byType(TextField);
    await tester.enterText(fields.at(0), 'krill://fixture');
    await tester.enterText(fields.at(1), _remote.name);
    await tester.pump();
    await tester.tap(find.widgetWithText(FilledButton, 'Add machine'));
    await tester.pumpAndSettle();

    expect(bridge.connections, [_remote.id]);
    expect(find.byType(DesktopShell), findsOneWidget);
    await tester.tap(find.byType(MachineSwitcher));
    await tester.pumpAndSettle();
    expect(find.text('This computer'), findsNothing);
    await tester.tap(find.text('Manage machines'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Forget Mac mini'));
    await tester.pumpAndSettle();

    expect(find.text('Pairing URI'), findsOneWidget);
    expect(bridge.connections, [_remote.id]);
  });

  testWidgets('remote_down_shows_badges_not_crash', (tester) async {
    final machine = FakeDesktopMachine(true);
    await _showShell(tester, machine);
    machine.phaseTo(ConnectionPhase.reconnecting);
    await tester.pump();

    expect(tester.takeException(), isNull);
    expect(find.byType(TerminalPane), findsNWidgets(2));
    expect(find.text('Reconnecting…'), findsNWidgets(2));
    expect(find.byTooltip('Mac mini, disconnected'), findsOneWidget);
    await tester.tap(find.byType(MachineSwitcher));
    await tester.pumpAndSettle();
    expect(find.text('Mac mini, disconnected'), findsOneWidget);
  });

  testWidgets('ctrl_shift_p_opens_palette_on_windows', (tester) async {
    final machine = FakeDesktopMachine();
    await _showShell(tester, machine);
    await tester.tap(find.byType(TerminalPane));
    await tester.pump();
    await tester.sendKeyDownEvent(LogicalKeyboardKey.controlLeft);
    await tester.sendKeyEvent(LogicalKeyboardKey.keyC);
    await tester.sendKeyUpEvent(LogicalKeyboardKey.controlLeft);
    expect(machine.inputs, [
      [3],
    ]);

    await _paletteChord(tester, LogicalKeyboardKey.metaLeft);
    expect(find.byType(CommandPalette), findsNothing);
    await _paletteChord(tester, LogicalKeyboardKey.controlLeft);
    expect(find.byType(CommandPalette), findsOneWidget);
    expect(machine.inputs, [
      [3],
    ]);
  });

  testWidgets('windows_terminal_paste_shortcuts_preserve_plain_ctrl_keys', (
    tester,
  ) async {
    final machine = FakeDesktopMachine();
    await _showShell(tester, machine);
    _mockClipboard(text: 'paste');
    await tester.tap(find.byType(TerminalPane));
    await tester.pump();

    const ctrl = LogicalKeyboardKey.controlLeft;
    const shift = LogicalKeyboardKey.shiftLeft;
    await _chord(tester, [ctrl], LogicalKeyboardKey.keyC);
    await _chord(tester, [ctrl], LogicalKeyboardKey.keyV);
    await _chord(tester, [ctrl, shift], LogicalKeyboardKey.keyV);
    await _chord(tester, [shift], LogicalKeyboardKey.insert);

    expect(machine.inputs, [
      [3],
      [22],
      'paste'.codeUnits,
      'paste'.codeUnits,
    ]);
  });

  testWidgets('windows_terminal_copy_shortcuts_copy_the_selection', (
    tester,
  ) async {
    final machine = FakeDesktopMachine();
    await _showShell(tester, machine);
    final copies = <String>[];
    _mockClipboard(copies: copies);
    final view = find.byType(TerminalView);
    await tester.tap(view);
    await tester.pump();
    tester.widget<TerminalView>(view).terminal.write('selected');
    final render = tester.state<TerminalViewState>(view).renderTerminal;
    expect(render.selectWord(const CellOffset(0, 0)), isNotNull);
    await tester.pump();

    const ctrl = LogicalKeyboardKey.controlLeft;
    const shift = LogicalKeyboardKey.shiftLeft;
    await _chord(tester, [ctrl, shift], LogicalKeyboardKey.keyC);
    await _chord(tester, [ctrl], LogicalKeyboardKey.insert);
    expect(copies, ['selected', 'selected']);
    expect(machine.inputs, isEmpty);
  });

  testWidgets('windows_rail_width_44', (tester) async {
    await _showShell(
      tester,
      FakeDesktopMachine(true),
      size: const Size(720, 480),
    );
    expect(tester.takeException(), isNull);
    expect(tester.getSize(find.byType(DesktopRail)).width, 44);

    final calls = <MethodCall>[];
    _mockWindow(calls);
    await initializeWindowsWindow();
    final minimum = calls.singleWhere(
      (call) => call.method == 'setMinimumSize',
    );
    expect(minimum.arguments, containsPair('width', 720.0));
    expect(minimum.arguments, containsPair('height', 480.0));
  });

  testWidgets('windows_blank_chrome_starts_window_drag', (tester) async {
    final calls = <MethodCall>[];
    await _showShell(tester, FakeDesktopMachine(), windowCalls: calls);

    final sidebar = tester.getTopLeft(find.byType(DesktopSidebar));
    final row = tester.getTopLeft(find.byType(DesktopTabRow));
    final lastTab = tester.getRect(find.byKey(const ValueKey('second')));
    final addTab = tester.getTopLeft(_tooltip('New tab'));
    final tabGap = Offset((lastTab.right + addTab.dx) / 2, lastTab.center.dy);
    for (final point in [
      sidebar + const Offset(20, 10),
      row + const Offset(20, 3),
      tabGap,
    ]) {
      await tester.dragFrom(point, const Offset(75, 0));
      expect(calls.removeLast().method, 'startDragging');
    }

    await tester.drag(find.text('Review tab'), const Offset(-50, 0));
    expect(calls.map((call) => call.method), isNot(contains('startDragging')));

    await tester.tap(_tooltip('Collapse sidebar'));
    await tester.pumpAndSettle();
    final rail = tester.getTopLeft(find.byType(DesktopRail));
    await tester.dragFrom(rail + const Offset(20, 10), const Offset(75, 0));
    await tester.pumpAndSettle();
    expect(calls.last.method, 'startDragging');
  });

  testWidgets('remote_posix_paths_render_unchanged', (tester) async {
    final machine = FakeDesktopMachine(true)
      ..update(const TermInfo(id: 1, cwd: '/home/alex/projects/krill'))
      ..update(const TermInfo(id: 2, cwd: '/srv/build/krill'));
    await _showShell(tester, machine);
    expect(
      find.textContaining('~/projects/krill', findRichText: true),
      findsOneWidget,
    );
    expect(
      find.textContaining('/srv/build/krill', findRichText: true),
      findsOneWidget,
    );
  });

  testWidgets('caption_buttons_have_labels', (tester) async {
    final calls = <MethodCall>[];
    await _showShell(tester, FakeDesktopMachine(), windowCalls: calls);
    final row = find.byType(DesktopTabRow);

    for (final label in [
      'Minimize window',
      'Maximize window',
      'Close window',
    ]) {
      final target = find.descendant(of: row, matching: _tooltip(label));
      expect(target, findsOneWidget);
      expect(tester.getSize(target), const Size.square(28));
      expect(find.bySemanticsLabel(label), findsOneWidget);
    }
    expect(
      tester.getTopRight(_tooltip('Close window')).dx,
      tester.getTopRight(row).dx,
    );
    for (final (label, method) in [
      ('Minimize window', 'minimize'),
      ('Maximize window', 'maximize'),
      ('Close window', 'close'),
    ]) {
      await tester.tap(_tooltip(label));
      expect(calls.last.method, method);
    }
  });
}

Finder _tooltip(String label) => find.byWidgetPredicate(
  (widget) => widget is Tooltip && widget.message == label,
);

void _windows([List<MethodCall>? calls]) {
  debugDefaultTargetPlatformOverride = TargetPlatform.windows;
  addTearDown(() => debugDefaultTargetPlatformOverride = null);
  _mockWindow(calls);
}

void _mockWindow(List<MethodCall>? calls) {
  const channel = MethodChannel('window_manager');
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  messenger.setMockMethodCallHandler(channel, (call) async {
    calls?.add(call);
    return call.method.startsWith('is') ? false : null;
  });
  addTearDown(() => messenger.setMockMethodCallHandler(channel, null));
}

void _mockClipboard({String? text, List<String>? copies}) {
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
    if (call.method == 'Clipboard.getData') return {'text': text};
    if (call.method == 'Clipboard.setData') {
      copies?.add((call.arguments as Map)['text'] as String);
    }
    return null;
  });
  addTearDown(
    () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
  );
}

Future<void> _chord(
  WidgetTester tester,
  List<LogicalKeyboardKey> modifiers,
  LogicalKeyboardKey key,
) async {
  for (final modifier in modifiers) {
    await tester.sendKeyDownEvent(modifier);
  }
  await tester.sendKeyEvent(key);
  for (final modifier in modifiers.reversed) {
    await tester.sendKeyUpEvent(modifier);
  }
  await tester.pump();
}

Future<void> _paletteChord(
  WidgetTester tester,
  LogicalKeyboardKey modifier,
) async {
  await tester.sendKeyDownEvent(modifier);
  await tester.sendKeyDownEvent(LogicalKeyboardKey.shiftLeft);
  await tester.sendKeyEvent(LogicalKeyboardKey.keyP);
  await tester.sendKeyUpEvent(LogicalKeyboardKey.shiftLeft);
  await tester.sendKeyUpEvent(modifier);
  await tester.pumpAndSettle();
}

Future<void> _showShell(
  WidgetTester tester,
  FakeDesktopMachine machine, {
  Size size = const Size(1280, 800),
  List<MethodCall>? windowCalls,
}) async {
  _windows(windowCalls);
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = size;
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(machine.dispose);
  await tester.pumpWidget(
    KrillApp(
      home: DesktopShell(
        machine: machine,
        local: false,
        footer: (compact) => MachineSwitcher(
          machines: const [_remote],
          active: _remote,
          phase: machine.phase,
          onSelect: (_) {},
          onAdd: () {},
          onManage: () {},
          compact: compact,
        ),
      ),
    ),
  );
  await tester.pump();
}

class _RemoteBridge implements RustLibApi {
  final connections = <String>[];
  final machines = [_local];

  @override
  Future<List<MachineInfo>> crateApiMachinesMachines({
    required String appDir,
  }) async => List.of(machines);

  @override
  Future<MachineInfo> crateApiMachinesAddMachine({
    required String appDir,
    required String pairUri,
    required String name,
    required String deviceName,
  }) async {
    expect(pairUri, 'krill://fixture');
    expect(name, _remote.name);
    machines.add(_remote);
    return _remote;
  }

  @override
  Future<void> crateApiMachinesRemoveMachine({
    required String appDir,
    required String id,
  }) async => machines.removeWhere((machine) => machine.id == id);

  @override
  MachineWatch crateApiWatchWatchMachine({
    required String appDir,
    required String machineId,
    String? daemonExe,
    required int retryDelayMs,
  }) {
    connections.add(machineId);
    return FakeMachineWatch();
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
