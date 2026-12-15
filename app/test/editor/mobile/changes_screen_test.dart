import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/mobile/changes_screen.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/mobile/chat_screen.dart';
import 'package:krill_app/mobile/first_connection.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/mobile/machines_store.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/git/views.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:material_ui/material_ui.dart';

import '../../support/fake_scm.dart' show entryView, statusView;
import 'fake_editor_daemon.dart';

const origin = SessionRef(
  machineId: 'host',
  space: 'Workspace',
  term: TermInfo(id: 5, label: 'Session', agent: 'claude'),
);

Future<(Fleet, MachinesStore)> makeTestFleet(
  List<FakeEditorDaemon> daemons,
) async {
  final store = MachinesStore(
    list: () async => const [
      MachineInfo(
        id: 'host',
        name: 'Server',
        kind: MachineKind.remote,
        addresses: [],
      ),
    ],
    add: (_, _) async => throw StateError('fixture'),
    forget: (_) async {},
  );
  await store.load();
  final remaining = daemons.iterator;
  final fleet = Fleet(
    store: store,
    create: (_) {
      remaining.moveNext();
      return remaining.current;
    },
  );
  await fleet.resume();
  return (fleet, store);
}

Future<Fleet> testFleet(FakeEditorDaemon daemon) async {
  final (fleet, store) = await makeTestFleet([daemon]);
  addTearDown(() {
    fleet.dispose();
    store.dispose();
  });
  return fleet;
}

Widget testApp(Widget home) => MaterialApp(
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: home,
);

Future<void> mountChanges(WidgetTester tester, FakeEditorDaemon daemon) async {
  stubScmReads(daemon);
  final fleet = await testFleet(daemon);
  await tester.pumpWidget(
    testApp(
      ChangesScreen(
        fleet: fleet,
        machineId: 'host',
        root: '/workspace',
        origin: origin,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

GitStatusView status([List<GitEntryView> entries = const []]) =>
    workspaceStatus(entries: entries);

GitStatusView workspaceStatus({
  List<GitEntryView> entries = const [],
  GitOperationView? operation,
  bool truncated = false,
  int ahead = 0,
}) => statusView(
  root: '/workspace',
  branch: 'topic',
  entries: entries,
  operation: operation,
  truncated: truncated,
  ahead: ahead,
);

void stubScmReads(FakeEditorDaemon daemon) {
  daemon.typed
    ..reply<GitLogPageView>(#gitLog, (_) => const GitLogPageView(commits: []))
    ..reply<GitBranchesView>(
      #gitBranches,
      (_) => const GitBranchesView(local: [], remote: []),
    )
    ..reply<GitPrView>(#gitPr, (_) => const GitPrView());
}

void replyStatus(FakeEditorDaemon daemon, GitStatusView Function() status) =>
    daemon.typed.reply<GitStatusView>(#gitStatus, (_) => status());

void main() {
  testWidgets('lists_entries_with_status_letter_and_path', (tester) async {
    final daemon = FakeEditorDaemon();
    replyStatus(
      daemon,
      () => workspaceStatus(
        entries: [
          entryView('src/a.rs', '.', 'M'),
          entryView('lib/b.rs', 'A', '.'),
          entryView('c.rs', '.', 'D'),
        ],
        truncated: true,
      ),
    );
    await mountChanges(tester, daemon);
    for (final text in [
      'M',
      'A',
      'D',
      'src/a.rs',
      'lib/b.rs',
      'c.rs',
      'Staged (1)',
      'Workspace · Server',
      'topic  ↑0 ↓0',
      'Some entries are omitted',
    ]) {
      expect(find.text(text), findsOneWidget);
    }
  });

  testWidgets('empty_and_not_repo_states', (tester) async {
    final daemon = FakeEditorDaemon();
    replyStatus(daemon, status);
    await mountChanges(tester, daemon);
    expect(find.text('No uncommitted changes'), findsOneWidget);
    daemon.typed.reply<GitStatusView>(
      #gitStatus,
      (_) => const RpcFailure(-32014, 'not_a_repository'),
    );
    await tester.drag(find.byType(ListView), const Offset(0, 400));
    await tester.pumpAndSettle();
    expect(find.text('This is not a Git repository'), findsOneWidget);
  });

  testWidgets('pull_to_refresh_calls_status_again', (tester) async {
    final daemon = FakeEditorDaemon();
    replyStatus(daemon, status);
    await mountChanges(tester, daemon);
    await tester.drag(find.byType(ListView), const Offset(0, 400));
    await tester.pumpAndSettle();
    final reads = daemon.typedCalls(#gitStatus);
    expect(reads.map((call) => call[#path]), ['/workspace', '/workspace']);
  });

  testWidgets('menu_entry_disabled_without_cwd', (tester) async {
    final fleet = await testFleet(
      FakeEditorDaemon(termsById: {5: origin.term}),
    );
    await tester.pumpWidget(
      testApp(
        ChatScreen(
          fleet: fleet,
          session: origin,
          onTerminal: () {},
          openChat: (_, _) async => ChatFeed(const Stream.empty(), () async {}),
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('More'));
    await tester.pumpAndSettle();
    final item = tester.widget<PopupMenuItem<String>>(
      find.widgetWithText(PopupMenuItem<String>, 'View changes'),
    );
    expect(item.enabled, isFalse);
    expect(find.text('The folder for this session is unknown'), findsOneWidget);
  });

  testWidgets('first_focus_is_title', (tester) async {
    final daemon = FakeEditorDaemon();
    replyStatus(daemon, status);
    await mountChanges(tester, daemon);
    final title = tester.element(find.byType(MobileTitle));
    final focus = tester.widget<Focus>(
      find.descendant(
        of: find.byType(MobileTitle),
        matching: find.byType(Focus),
      ),
    );
    expect(focus.autofocus, isTrue);
    expect(
      FocusManager.instance.primaryFocus?.context
          ?.findAncestorWidgetOfExactType<MobileTitle>(),
      same(title.widget),
    );
  });
}
