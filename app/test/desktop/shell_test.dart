import 'dart:async';
import 'dart:io';

import 'package:flutter_rust_bridge/flutter_rust_bridge_for_generated.dart';
import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/desktop/palette.dart';
import 'package:krill_app/desktop/pane_frame.dart';
import 'package:krill_app/desktop/rail.dart';
import 'package:krill_app/desktop/sheet.dart';
import 'package:krill_app/desktop/shell.dart';
import 'package:krill_app/desktop/sidebar.dart';
import 'package:krill_app/desktop/side_panel.dart';
import 'package:krill_app/desktop/tab_row.dart';
import 'package:krill_app/editor/desktop/open_editor.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/session.dart' show Session;
import 'package:krill_app/src/rust/frb_generated.dart';
import 'package:krill_app/terminal/terminal_pane.dart';
import 'package:krill_app/widgets/icon_button.dart';

import '../editor/document_test.dart' show FakeEditorRpc;
import 'desktop_fixture.dart';

void main() {
  testWidgets('Source control uses the Shell machine typed session', (
    tester,
  ) async {
    final machine = FakeDesktopMachine();
    await _show(tester, machine);

    await tester.tap(find.text('Source control'));
    await tester.pumpAndSettle();

    expect(find.byType(SidePanel), findsOneWidget);
    expect(find.text('No uncommitted changes'), findsOneWidget);
    expect(machine.fake.gitStatusPaths, ['/project']);
  });

  testWidgets('sidebar_button_shows_badge_and_opens_view', (tester) async {
    await _show(tester, InboxDesktopMachine(badge: true));
    final button = _iconButton('Inbox, 1 open item');
    expect(
      find.descendant(of: find.byType(DesktopSidebar), matching: button),
      findsOneWidget,
    );
    expect(find.text('1'), findsOneWidget);
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(find.text('Profile proposal'), findsOneWidget);
  });

  testWidgets('terminal_sheet_kept_offstage_while_inbox_open', (tester) async {
    final machine = InboxDesktopMachine();
    await _show(tester, machine);
    final sheet = tester.element(find.byType(Sheet));
    final terminal = tester.state(find.byType(TerminalPane));
    final attachments = machine.fake.attached.length;
    await _openInbox(tester);
    expect(find.byType(Sheet), findsNothing);
    expect(
      tester.element(find.byType(Sheet, skipOffstage: false)),
      same(sheet),
    );
    expect(
      tester.state(find.byType(TerminalPane, skipOffstage: false)),
      same(terminal),
    );
    expect(machine.fake.attached, hasLength(attachments));
  });

  testWidgets('escape_returns_to_sheet', (tester) async {
    await _show(tester, InboxDesktopMachine());
    await _openInbox(tester);
    await tester.tap(find.text('Profile proposal'));
    await tester.pumpAndSettle();
    await tester.sendKeyEvent(LogicalKeyboardKey.escape);
    await tester.pumpAndSettle();
    expect(find.text('Profile proposal'), findsNothing);
    expect(find.byType(Sheet), findsOneWidget);
  });

  testWidgets('space_switch_closes_inbox', (tester) async {
    await _show(tester, InboxDesktopMachine());
    await _openInbox(tester);
    await tester.tap(find.text('Another space'));
    await tester.pumpAndSettle();
    expect(find.text('Profile proposal'), findsNothing);
    expect(_iconButton('Close Inbox'), findsNothing);
  });

  testWidgets('palette_has_inbox_and_wiki_entries', (tester) async {
    await _show(tester, InboxDesktopMachine());
    tester.widget<DesktopSidebar>(find.byType(DesktopSidebar)).onSearch!();
    await tester.pumpAndSettle();
    final palette = tester.widget<CommandPalette>(find.byType(CommandPalette));
    expect(
      palette.entries
          .where((entry) => entry.group == PaletteGroup.app)
          .map((entry) => entry.title),
      containsAll(['Open Inbox', 'Open Wiki']),
    );
    palette.onSelected!(
      palette.entries.singleWhere((entry) => entry.title == 'Open Wiki'),
    );
    await tester.pumpAndSettle();
    expect(find.text('Review'), findsOneWidget);
  });

  testWidgets('rail_button_opens_view', (tester) async {
    await _show(tester, InboxDesktopMachine(), width: 700);
    expect(
      find.descendant(
        of: find.byType(DesktopRail),
        matching: _iconButton('Inbox, 0 open items'),
      ),
      findsOneWidget,
    );
    await _openInbox(tester);
    expect(find.text('Profile proposal'), findsOneWidget);
  });

  final dylib = Platform.environment['KRILL_BRIDGE_DYLIB'];
  testWidgets('terminal_shell_allocates_editor_tabs_on_first_open', (
    tester,
  ) async {
    if (dylib != null) {
      await tester.runAsync(
        () => RustLib.init(externalLibrary: ExternalLibrary.open(dylib)),
      );
      addTearDown(RustLib.dispose);
    }
    final machine = _EditorMachine();
    final editors = DesktopEditorSession(machine);
    addTearDown(editors.dispose);
    await _show(tester, machine, editorSession: editors);
    final context = tester.element(find.byType(TerminalPane));
    final tabRow = tester.widget<DesktopTabRow>(find.byType(DesktopTabRow));

    expect(EditorTabsScope.maybeOf(context)!.tabs, isNull);
    expect(EditorTabsScope.maybeOf(context)!.intelligence, isNull);
    tabRow.onSelect(machine.layout.spaces.single.tabs.last.id);
    await tester.pump();

    final terminal = tester.element(find.byType(TerminalPane));
    expect(EditorTabsScope.maybeOf(terminal)!.tabs, isNull);
    expect(EditorTabsScope.maybeOf(terminal)!.intelligence, isNull);
    expect(machine.statusRequests, 0);
    await tester.runAsync(
      () => openEditor(terminal, '/project/file.txt', line: 2, character: 1),
    );

    final tabs = editors.tabs!;
    final file = tabs.activeTab('space')!;
    expect(
      (file.kind.path, file.line, file.character),
      ('/project/file.txt', 2, 1),
    );
    expect(file.doc?.leasedByMe, isTrue);
    expect(machine.editorRpc.called('doc.open'), hasLength(1));
    await tester.pump();
    if (dylib != null) {
      expect(
        tester
            .widget<EditorTabsScope>(find.byType(EditorTabsScope))
            .intelligence,
        isNotNull,
      );
      expect(machine.statusRequests, greaterThan(0));
    }
    await tester.runAsync(() => tabs.close('space', file.id));
    await tester.pump();
    final afterClose = machine.statusRequests;
    await tester.pump(const Duration(seconds: 31));
    expect(machine.statusRequests, afterClose);
  });

  testWidgets('diagnostics_are_removed_when_the_hidden_document_closes', (
    tester,
  ) async {
    await tester.runAsync(
      () => RustLib.init(externalLibrary: ExternalLibrary.open(dylib!)),
    );
    addTearDown(RustLib.dispose);
    final machine = _EditorMachine();
    final editors = DesktopEditorSession(machine);
    addTearDown(editors.dispose);
    await _show(tester, machine, editorSession: editors);

    const path = '/project/file.txt';
    final terminal = tester.element(find.byType(TerminalPane));
    await tester.runAsync(() => openEditor(terminal, path));
    await tester.pump();
    final session = tester
        .widget<EditorTabsScope>(find.byType(EditorTabsScope))
        .intelligence!;
    final tabs = editors.tabs!;
    final file = tabs.activeTab('space')!;
    machine.publishDiagnostic(path);
    await tester.pump();
    expect(session.diagnostics.countsFor(path).errors, 1);

    tester.widget<DesktopTabRow>(find.byType(DesktopTabRow)).onSelect('first');
    await tester.pump();
    expect(session.diagnostics.countsFor(path).errors, 1);
    await tester.runAsync(() => tabs.close('space', file.id));
    await tester.pump();
    expect(session.diagnostics.forPath(path), isEmpty);
    expect(session.diagnostics.totals.errors, 0);
  }, skip: dylib == null);

  testWidgets("close_follows_the_clicked_term_after_remote_split", (
    tester,
  ) async {
    final machine = _EditingMachine();
    await _show(tester, machine);
    _firstPane(tester).onClose();
    await tester.pump();
    machine.replaceRoot(
      const SplitNode(
        dir: SplitDir.row,
        a: SplitNode(dir: SplitDir.column, a: PaneNode(3), b: PaneNode(1)),
        b: PaneNode(2),
      ),
    );
    await tester.pump();
    await tester.tap(find.text("Close pane").last);
    await tester.pumpAndSettle();

    expect(
      machine.layout.spaces.single.tabs.single.root.panes.map((p) => p.term),
      [3, 2],
    );
    expect(machine.closeCalls, [("kill", 1), ("rm", 1)]);
    expect(
      machine.calls.indexWhere((call) => call.$1 == "layout.terminal_set"),
      lessThan(machine.calls.indexWhere((call) => call.$1 == "kill")),
    );
  });

  testWidgets("replaced_pane_shows_layout_conflict_without_killing", (
    tester,
  ) async {
    final machine = _EditingMachine();
    await _show(tester, machine);
    _firstPane(tester).onClose();
    await tester.pump();
    machine.replaceRoot(const PaneNode(3));
    await tester.pump();
    await tester.tap(find.text("Close pane").last);
    await tester.pumpAndSettle();

    expect(
      find.text("Another device changed the layout. Try again."),
      findsOneWidget,
    );
    expect(machine.layout.spaces.single.tabs.single.root.panes.single.term, 3);
    expect(machine.closeCalls, isEmpty);
  });

  testWidgets("close_tab_cleans_up_the_tab_from_the_saved_revision", (
    tester,
  ) async {
    final machine = _EditingMachine();
    await _show(tester, machine);
    tester
        .widget<DesktopTabRow>(find.byType(DesktopTabRow))
        .onClose(machine.layout.spaces.single.tabs.single);
    await tester.pump();
    machine.beforeSave = () => machine.replaceRoot(
      const SplitNode(dir: SplitDir.column, a: PaneNode(3), b: PaneNode(2)),
    );
    await tester.tap(find.text("Close tab").last);
    await tester.pumpAndSettle();

    expect(machine.layout.spaces.single.tabs, isEmpty);
    expect(machine.closeCalls, [
      ("kill", 3),
      ("rm", 3),
      ("kill", 2),
      ("rm", 2),
    ]);
  });

  testWidgets("split_follows_the_clicked_term_after_launch", (tester) async {
    final machine = _EditingMachine();
    await _show(tester, machine);
    _firstPane(tester).onSplit(SplitDir.column);
    await tester.pump();
    machine.replaceRoot(
      const SplitNode(dir: SplitDir.row, a: PaneNode(3), b: PaneNode(1)),
    );
    machine.launch.complete({"id": 4});
    await tester.pumpAndSettle();

    final root = machine.layout.spaces.single.tabs.single.root as SplitNode;
    expect(root.a.panes.single.term, 3);
    expect(root.b.panes.map((p) => p.term), [1, 4]);
    expect(machine.closeCalls, isEmpty);
  });

  testWidgets("new_tab_replays_the_launch_after_a_lost_reply", (tester) async {
    final machine = _EditingMachine()..loseRunReply = true;
    await _show(tester, machine);
    tester.widget<DesktopTabRow>(find.byType(DesktopTabRow)).onNewTab!();
    machine.launch.complete({"id": 4});
    await tester.pumpAndSettle();

    final runs = machine.calls
        .where((call) => call.$1 == 'term.run_idempotent')
        .toList();
    expect(runs, hasLength(2));
    expect(runs.first.$2['request_id'], isA<String>());
    expect(runs.first.$2['reconcile_registration'], isTrue);
    expect(runs.last.$2['request_id'], runs.first.$2['request_id']);
    expect(machine.layout.spaces.single.tabs.last.root.panes.single.term, 4);
  });

  testWidgets("split_keeps_the_pty_when_the_saved_layout_reply_is_lost", (
    tester,
  ) async {
    final machine = _EditingMachine()..loseLayoutReply = true;
    await _show(tester, machine);
    _firstPane(tester).onSplit(SplitDir.column);
    machine.launch.complete({"id": 4});
    await tester.pumpAndSettle();

    expect(machine.closeCalls, isEmpty);
    final root = machine.layout.spaces.single.tabs.single.root;
    expect(root.panes.map((pane) => pane.term), [1, 4, 2]);
    expect(find.text('Could not complete the action'), findsNothing);
  });

  testWidgets('blocked_row_focuses_pane', (tester) async {
    final machine = FakeDesktopMachine();
    await _show(tester, machine);
    expect(tester.widget<PaneFrame>(find.byType(PaneFrame)).term?.id, 1);
    await tester.tap(find.text('Needs Review'));
    await tester.pump();
    final frame = tester.widget<PaneFrame>(find.byType(PaneFrame));
    expect(frame.term?.id, 2);
    expect(frame.focused, isTrue);
  });

  testWidgets('phone_driving_blocks_input_until_take_back', (tester) async {
    final machine = FakeDesktopMachine();
    machine.update(
      const TermInfo(id: 1, size: TermSize(mode: SizeMode.phoneDriving)),
    );
    await _show(tester, machine);
    expect(
      tester.widget<TerminalPane>(find.byType(TerminalPane)).inputBlocked,
      isTrue,
    );
    await tester.tap(find.text('Take back'));
    await tester.pump();
    expect(
      machine.calls.singleWhere((entry) => entry.$1 == 'term.size.reclaim').$2,
      {'id': 1},
    );
    expect(
      tester.widget<TerminalPane>(find.byType(TerminalPane)).inputBlocked,
      isFalse,
    );
  });

  testWidgets('phone_sized_restore_all_calls_rpc', (tester) async {
    final machine = FakeDesktopMachine();
    machine.update(
      const TermInfo(id: 1, size: TermSize(mode: SizeMode.phoneSized)),
    );
    await _show(tester, machine);
    expect(
      tester.widget<TerminalPane>(find.byType(TerminalPane)).inputBlocked,
      isFalse,
    );
    await tester.tap(find.text('Restore all on this computer'));
    await tester.pump();
    expect(
      machine.calls.map((entry) => entry.$1),
      contains('term.size.restore_all'),
    );
  });

  testWidgets('exited_pane_shows_exit_and_does_not_attach', (tester) async {
    final machine = FakeDesktopMachine();
    machine.update(const TermInfo(id: 1, state: TermState.exited, exitCode: 7));
    await _show(tester, machine);
    expect(find.text('Done'), findsWidgets);
    expect(find.text('Exit code 7'), findsOneWidget);
    expect(machine.fake.attached, isEmpty);
  });

  testWidgets('daemon_restart_shows_badges_then_recovers', (tester) async {
    final machine = FakeDesktopMachine(true);
    await _show(tester, machine);
    machine.phaseTo(ConnectionPhase.reconnecting);
    await tester.pump();
    expect(find.text('Reconnecting…'), findsNWidgets(2));
    expect(find.byType(TerminalPane), findsNWidgets(2));
    machine.phaseTo(ConnectionPhase.live);
    await tester.pump();
    expect(find.text('Reconnecting…'), findsNothing);
  });

  testWidgets('narrow_window_collapses_to_rail', (tester) async {
    await _show(tester, FakeDesktopMachine(), width: 720);
    expect(tester.getSize(find.byType(DesktopRail)).width, 76);
  });

  testWidgets('blocked_toast_appears_once_per_transition', (tester) async {
    final machine = FakeDesktopMachine();
    await _show(tester, machine);
    expect(find.text('Needs you · Needs Review'), findsNothing);
    machine.update(
      const TermInfo(
        id: 2,
        label: 'Needs Review',
        agent: 'codex',
        status: AgentStatus.idle,
      ),
    );
    await tester.pump();
    machine.update(blockedFixtureTerm);
    await tester.pump();
    expect(find.text('Needs you · Needs Review'), findsOneWidget);
    machine.update(blockedFixtureTerm);
    await tester.pump();
    expect(find.text('Needs you · Needs Review'), findsOneWidget);
  });
}

Future<void> _openInbox(WidgetTester tester) async {
  await tester.tap(_iconButton('Inbox, 0 open items'));
  await tester.pumpAndSettle();
}

Future<void> _show(
  WidgetTester tester,
  FakeDesktopMachine machine, {
  double width = 1280,
  DesktopEditorSession? editorSession,
}) async {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = Size(width, 800);
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  addTearDown(machine.dispose);
  await tester.pumpWidget(
    KrillApp(
      home: DesktopShell(machine: machine, editorSession: editorSession),
    ),
  );
  await tester.pump();
}

PaneFrame _firstPane(WidgetTester tester) => tester
    .widgetList<PaneFrame>(find.byType(PaneFrame))
    .firstWhere((frame) => frame.term?.id == 1);

class _EditorMachine extends FakeDesktopMachine {
  final editorRpc = FakeEditorRpc();
  final _events = StreamController<JsonObject>.broadcast();
  int get statusRequests =>
      calls.where((call) => call.$1 == 'lsp.status').length;

  @override
  Stream<JsonObject> get rawEvents => _events.stream;

  void publishDiagnostic(String path) {
    _events.add({
      'type': 'lsp',
      'method': 'textDocument/publishDiagnostics',
      'params': {
        'uri': Uri.file(path).toString(),
        'diagnostics': [
          {
            'message': 'A diagnostic from the open file',
            'severity': 1,
            'range': {
              'start': {'line': 0, 'character': 0},
              'end': {'line': 0, 'character': 1},
            },
          },
        ],
      },
    });
  }

  @override
  Future<T> rpc<T>(Future<T> Function(Session session) body) =>
      editorRpc.rpc(body);

  @override
  Future<JsonObject> call(String method, [JsonObject params = const {}]) =>
      method.startsWith('doc.')
      ? editorRpc.call(method, params)
      : super.call(method, params);

  @override
  void dispose() {
    unawaited(_events.close());
    super.dispose();
  }
}

class _EditingMachine extends FakeDesktopMachine {
  _EditingMachine() : super(true) {
    document = super.layout;
    values[3] = const TermInfo(id: 3);
    values[4] = const TermInfo(id: 4);
  }

  late Layout document;
  final launch = Completer<JsonObject>();
  void Function()? beforeSave;
  bool loseRunReply = false;
  bool loseLayoutReply = false;
  final _terminalWrites = <String>{};

  @override
  Layout get layout => document;

  void replaceRoot(Node root) {
    final space = document.spaces.single;
    acceptLayout(
      Layout(
        rev: document.rev + 1,
        spaces: [
          space.withTabs([space.tabs.single.withRoot(root)]),
        ],
      ),
    );
  }

  @override
  void acceptLayout(Layout layout) {
    document = layout;
    super.acceptLayout(layout);
  }

  List<(String, int)> get closeCalls => [
    for (final (method, params) in calls)
      if (method == "kill" || method == "rm") (method, params["id"] as int),
  ];

  Set<int> _registeredTerms(Layout layout) => layout.spaces
      .expand((space) => space.tabs)
      .expand((tab) => tab.root.panes)
      .map((pane) => pane.term)
      .whereType<int>()
      .toSet();

  @override
  Future<JsonObject> call(String method, [JsonObject params = const {}]) async {
    switch (method) {
      case "layout.set":
      case "layout.terminal_set":
        calls.add((method, params));
        final key = params['request_id'] as String?;
        if (_terminalWrites.contains(key)) {
          return {...document.toJson(), 'pending_closes': <int>[]};
        }
        final beforeCall = beforeSave;
        beforeSave = null;
        beforeCall?.call();
        if (params["expect_rev"] != document.rev) {
          throw const RpcFailure(-32009, "stale_rev");
        }
        final saved = {
          "rev": document.rev + 1,
          "spaces": params["spaces"],
          "pending_closes": <int>[],
        };
        if (key != null) {
          _terminalWrites.add(key);
          final updated = Layout.fromJson(saved);
          final retained = _registeredTerms(updated);
          if (params['terminal'] == null) {
            for (final id in _registeredTerms(document).difference(retained)) {
              calls.add(('kill', {'id': id}));
              calls.add(('rm', {'id': id}));
            }
          }
          acceptLayout(updated);
        }
        if (loseLayoutReply) {
          loseLayoutReply = false;
          acceptLayout(Layout.fromJson(saved));
          throw const RpcFailure(-32004, "unavailable");
        }
        return saved;
      case "layout.get":
        return document.toJson();
      case "term.run_idempotent":
        calls.add((method, params));
        if (loseRunReply) {
          loseRunReply = false;
          throw const RpcFailure(-32004, "unavailable");
        }
        return launch.future;
      case "term.wait":
        return {"satisfied": true};
      default:
        return super.call(method, params);
    }
  }
}

Finder _iconButton(String label) => find.byWidgetPredicate(
  (widget) => widget is KrillIconButton && widget.label == label,
);
