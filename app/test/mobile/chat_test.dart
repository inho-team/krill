import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/mobile/chat_screen.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/mobile/machines_store.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:material_ui/material_ui.dart';

const _server = MachineInfo(
  id: 'host',
  name: 'Server',
  kind: MachineKind.remote,
  addresses: [],
);
const _options = [
  PromptOption(index: 1, label: 'Yes'),
  PromptOption(index: 2, label: 'Always'),
];

class _Machine extends MachineState {
  _Machine(this.options, {this.failure, this.online = true})
    : super(open: () async => throw StateError('fixture'));

  final List<PromptOption> options;
  final Exception? failure;
  bool online;
  int statusSeq = 1;
  final calls = <(String, JsonObject)>[];

  TermInfo get term => TermInfo(
    id: 5,
    label: 'My session',
    agent: 'claude',
    status: AgentStatus.blocked,
    statusSeq: statusSeq,
    prompt: Prompt(
      kind: 'permission',
      title: 'Run the command?',
      body: ['git status'],
      options: options,
      fingerprint: 'fingerprint',
    ),
  );

  @override
  Map<int, TermInfo> get terms => {5: term};

  @override
  ConnectionPhase get phase =>
      online ? ConnectionPhase.live : ConnectionPhase.reconnecting;

  @override
  Future<void> start() async {}

  void goOnline() {
    online = true;
    notifyListeners();
  }

  void goOffline() {
    online = false;
    notifyListeners();
  }

  void repeatPrompt() {
    statusSeq += 2;
    notifyListeners();
  }

  @override
  Future<JsonObject> call(String method, [JsonObject params = const {}]) async {
    calls.add((method, params));
    if (failure case final failure?) throw failure;
    return {};
  }
}

Future<void> _mount(
  WidgetTester tester,
  _Machine machine, {
  String? appDir,
}) async {
  final store = MachinesStore(
    appDir: appDir,
    list: () async => [_server],
    add: (uri, device) async => throw StateError('fixture'),
    forget: (id) async {},
  );
  final fleet = Fleet(store: store, create: (_) => machine);
  await tester.runAsync(() async {
    await store.load();
    await fleet.resume();
  });
  addTearDown(() {
    fleet.dispose();
    store.dispose();
  });
  await tester.pumpWidget(
    MaterialApp(
      localizationsDelegates: appLocalizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: ChatScreen(
        fleet: fleet,
        session: SessionRef(machineId: 'host', term: machine.term),
        onTerminal: () {},
        openChat: (_, _) async => ChatFeed(const Stream.empty(), () async {}),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Future<void> _awaitView(WidgetTester tester, bool Function() done) async {
  for (var step = 0; step < 100 && !done(); step++) {
    await tester.runAsync(() async {
      await Future<void>.delayed(const Duration(milliseconds: 10));
    });
    await tester.pump(const Duration(milliseconds: 50));
  }
  expect(done(), isTrue);
}

void main() {
  testWidgets('prompt_card_shows_command_and_options', (tester) async {
    await _mount(tester, _Machine(_options));
    expect(find.text('Claude asks'), findsOneWidget);
    expect(find.text('git status'), findsOneWidget);
    expect(find.text('Yes'), findsOneWidget);
    expect(find.text('Always'), findsOneWidget);
  });

  testWidgets('answer_sends_fingerprint', (tester) async {
    final machine = _Machine(_options);
    await _mount(tester, machine);
    await tester.tap(find.text('Yes'));
    await tester.pumpAndSettle();
    expect(machine.calls.single.$1, 'prompt.answer');
    expect(machine.calls.single.$2, {
      'id': 5,
      'index': 1,
      'expect': 'fingerprint',
    });
  });

  testWidgets('stale_card_is_dropped', (tester) async {
    final machine = _Machine(
      _options,
      failure: const RpcFailure(-32012, 'prompt_changed'),
    );
    await _mount(tester, machine);
    await tester.tap(find.text('Yes'));
    await tester.pumpAndSettle();
    expect(find.text('Yes'), findsNothing);
    expect(find.text('Already answered or changed'), findsOneWidget);
    expect(machine.calls, hasLength(1));
  });

  testWidgets('same fingerprint reappears for a new blocked status', (
    tester,
  ) async {
    final machine = _Machine(_options);
    await _mount(tester, machine);
    await tester.ensureVisible(find.text('Not now'));
    await tester.tap(find.text('Not now'));
    await tester.pumpAndSettle();
    expect(find.text('Yes'), findsNothing);

    machine.repeatPrompt();
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Yes'));
    await tester.tap(find.text('Yes'));
    await tester.pumpAndSettle();
    expect(machine.calls.single.$2['expect'], 'fingerprint');
    expect(find.text('Yes'), findsNothing);

    machine.repeatPrompt();
    await tester.pumpAndSettle();
    expect(find.text('Yes'), findsOneWidget);
  });

  testWidgets('reply_while_pending_keeps_draft', (tester) async {
    final machine = _Machine(
      _options,
      failure: const RpcFailure(-32015, 'prompt_pending'),
    );
    await _mount(tester, machine);
    await tester.enterText(find.byType(TextField), 'keep this draft');
    await tester.pump();
    await tester.tap(find.byTooltip('Send'));
    await tester.pumpAndSettle();
    expect(find.text('keep this draft'), findsOneWidget);
    expect(find.text('Answer the request above first.'), findsOneWidget);
  });

  testWidgets('empty_options_only_terminal_button', (tester) async {
    await _mount(tester, _Machine([]));
    expect(find.text('Answer in terminal'), findsOneWidget);
    expect(find.text('Stop'), findsNothing);
    expect(find.text('Not now'), findsNothing);
  });

  testWidgets('offline_reply_is_queued_then_sent', (tester) async {
    final machine = _Machine(_options, online: false);
    await _mount(tester, machine);
    for (final message in ['first', 'second']) {
      await tester.enterText(find.byType(TextField), message);
      await tester.pump();
      await tester.tap(find.byTooltip('Send'));
      await tester.pumpAndSettle();
    }
    expect(machine.calls, isEmpty);
    machine.goOnline();
    await tester.pumpAndSettle();
    expect(machine.calls.map((call) => call.$2['text']), ['first', 'second']);
  });

  testWidgets('draft and offline send survive reopening', (tester) async {
    final directory = Directory.systemTemp.createTempSync('krill-chat-test');
    addTearDown(() => directory.deleteSync(recursive: true));
    final first = _Machine([], online: false);
    await _mount(tester, first, appDir: directory.path);
    await _awaitView(
      tester,
      () => tester.widget<TextField>(find.byType(TextField)).enabled != false,
    );
    await tester.enterText(find.byType(TextField), 'queued offline');
    await tester.pump();
    await tester.tap(find.byTooltip('Send'));
    await tester.pumpAndSettle();
    await _awaitView(
      tester,
      () => find.text('queued offline').evaluate().isEmpty,
    );
    await tester.enterText(find.byType(TextField), 'unfinished draft');
    await tester.pumpAndSettle();
    await tester.pumpWidget(const SizedBox());

    final second = _Machine([], online: false);
    await _mount(tester, second, appDir: directory.path);
    await _awaitView(
      tester,
      () => find.text('unfinished draft').evaluate().isNotEmpty,
    );
    second.goOnline();
    await _awaitView(tester, () => second.calls.isNotEmpty);
    expect(second.calls.single.$2['text'], 'queued offline');
    await _awaitView(
      tester,
      () =>
          find.text("Sends when you're back online").evaluate().isEmpty &&
          !Directory(directory.path)
              .listSync(recursive: true)
              .any((file) => file.path.endsWith('.tmp')),
    );
  });

  testWidgets('ambiguous send with a new draft is never replayed', (
    tester,
  ) async {
    final directory = Directory.systemTemp.createTempSync(
      'krill-chat-uncertain',
    );
    addTearDown(() => directory.deleteSync(recursive: true));
    final first = _Machine([], online: false, failure: Exception('lost reply'));
    await _mount(tester, first, appDir: directory.path);
    await _awaitView(
      tester,
      () => tester.widget<TextField>(find.byType(TextField)).enabled != false,
    );
    await tester.enterText(find.byType(TextField), 'possibly delivered');
    await tester.pump();
    await tester.tap(find.byTooltip('Send'));
    await tester.pumpAndSettle();
    await _awaitView(
      tester,
      () => find.text('possibly delivered').evaluate().isEmpty,
    );
    await tester.enterText(find.byType(TextField), 'new draft');
    first.goOnline();
    await _awaitView(
      tester,
      () => find.text('Delivery unconfirmed').evaluate().isNotEmpty,
    );
    first.goOffline();
    first.goOnline();
    await tester.pumpAndSettle();
    expect(first.calls, hasLength(1));
    await tester.pumpWidget(const SizedBox());

    final second = _Machine([]);
    await _mount(tester, second, appDir: directory.path);
    await _awaitView(
      tester,
      () => find.text('Delivery unconfirmed').evaluate().isNotEmpty,
    );
    expect(second.calls, isEmpty);
    expect(find.text('new draft'), findsOneWidget);
  });

  testWidgets('focus_lands_on_command_block_from_blocked_row', (tester) async {
    await _mount(tester, _Machine(_options));
    final focus = tester.widget<Focus>(
      find.byKey(const ValueKey('prompt-command-focus')),
    );
    expect(focus.focusNode!.hasPrimaryFocus, isTrue);
    expect(tester.testTextInput.isVisible, isFalse);
  });
}
