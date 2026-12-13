import 'dart:async';
import 'dart:io';

import 'package:flutter_rust_bridge/flutter_rust_bridge_for_generated.dart'
    show AnyhowException;
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/mobile/chat_screen.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/mobile/machines_store.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/chat.dart';
import 'package:krill_app/src/rust/api/chat/channel.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:krill_app/src/rust/api/session.dart' show Session;
import 'package:material_ui/material_ui.dart';

import '../support/fake_session.dart';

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
  _Machine(
    this.options, {
    this.failure,
    this.receipt = const ChatReplyView(confirmed: true),
    this.history,
    this.online = true,
  }) : super(watch: () => throw StateError('fixture')) {
    _fake
      ..reply<ChatPageView>(#chatHistory, (call) {
        if (history == null) {
          return const RpcFailure(-32601, 'method_not_found');
        }
        return history!(call.namedArguments[#before] as int?);
      })
      ..reply<void>(#promptAnswer, (call) {
        calls.add((
          'prompt.answer',
          {
            'id': call.namedArguments[#id],
            'index': call.namedArguments[#index],
            'expect': call.namedArguments[#expect],
          },
        ));
        return failure;
      })
      ..reply<ChatReplyView>(#chatReply, (call) {
        calls.add((
          'chat.reply',
          {
            'id': call.namedArguments[#id],
            'text': call.namedArguments[#text],
            'confirm': call.namedArguments[#confirm],
          },
        ));
        return failure ?? receipt;
      })
      ..reply<void>(#sendBytes, (call) => failure)
      ..reply<void>(#termSizeReclaim, (call) => failure);
  }

  final List<PromptOption> options;
  Exception? failure;
  final ChatReplyView receipt;
  final FutureOr<ChatPageView> Function(int? before)? history;
  final _fake = FakeSession();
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
  Future<T> rpc<T>(Future<T> Function(Session session) body) => body(_fake);
}

ChatRowView _row(int id) => ChatRowView(
  cursor: id,
  item: ChatItemView.message(role: ChatRoleView.assistant, text: 'Message $id'),
  truncated: false,
);

Future<void> _mount(
  WidgetTester tester,
  _Machine machine, {
  String? appDir,
  Future<ChatFeed> Function(Session?, int?)? openChat,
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
        openChat:
            openChat ??
            (_, _) async => ChatFeed(const Stream.empty(), () async {}),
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

  testWidgets(
    'scrolling to the top pages before the cursor without moving the visible row',
    (tester) async {
      final older = Completer<ChatPageView>();
      final requests = <int?>[];
      final machine = _Machine(
        [],
        history: (before) {
          requests.add(before);
          if (before != null) return older.future;
          return ChatPageView(
            entries: [for (var id = 21; id <= 60; id++) _row(id)],
            before: 21,
            resume: 60,
            session: 'fixture',
          );
        },
      );
      final cursors = <int?>[];
      await _mount(
        tester,
        machine,
        openChat: (_, cursor) async {
          cursors.add(cursor);
          return ChatFeed(const Stream.empty(), () async {});
        },
      );
      expect(requests, [null]);
      expect(cursors, [60]);
      expect(find.text('Message 60'), findsOneWidget);

      final scrollable = find.descendant(
        of: find.byType(CustomScrollView),
        matching: find.byType(Scrollable),
      );
      final position = tester.state<ScrollableState>(scrollable.first).position;
      for (var step = 0; step < 10 && requests.length == 1; step++) {
        position.jumpTo(position.maxScrollExtent);
        await tester.pump();
      }
      expect(requests, [null, 21]);
      final anchor = find.text('Message 21');
      final y = tester.getTopLeft(anchor).dy;
      older.complete(
        ChatPageView(
          entries: [for (var id = 1; id <= 20; id++) _row(id)],
          resume: 20,
          session: 'fixture',
        ),
      );
      await tester.pumpAndSettle();
      expect(tester.getTopLeft(anchor).dy, closeTo(y, 1));
      expect(position.maxScrollExtent, greaterThan(position.pixels));
    },
  );

  testWidgets(
    'paging beyond the retained window keeps the oldest visible row',
    (tester) async {
      final requests = <int?>[];
      final machine = _Machine(
        [],
        history: (before) {
          requests.add(before);
          final end = (before ?? 1001) - 1;
          return ChatPageView(
            entries: [for (var id = end - 199; id <= end; id++) _row(id)],
            before: end > 200 ? end - 199 : null,
            resume: end,
            session: 'fixture',
          );
        },
      );
      await _mount(tester, machine);
      for (var i = 0; i < 3; i++) {
        await tester.tap(find.text('Load earlier messages'));
        await tester.pumpAndSettle();
      }
      expect(requests, [null, 801, 601, 401]);

      final scrollable = find.descendant(
        of: find.byType(CustomScrollView),
        matching: find.byType(Scrollable),
      );
      final position = tester.state<ScrollableState>(scrollable.first).position;
      // Lay out the actual upper edge before releasing the next response.
      for (var i = 0; i < 10 && requests.length < 5; i++) {
        position.jumpTo(position.maxScrollExtent);
        await tester.pump();
      }
      await tester.pumpAndSettle();
      expect(requests, [null, 801, 601, 401, 201]);
      expect(find.text('Message 201').hitTestable(), findsOneWidget);
      expect(find.text('Back to latest messages'), findsOneWidget);
      await tester.tap(find.text('Back to latest messages'));
      final latest = find.text('Message 1000');
      await _awaitView(tester, () => latest.evaluate().isNotEmpty);
      expect(requests, [null, 801, 601, 401, 201, null]);
      expect(latest, findsOneWidget);
      expect(
        tester
            .getRect(find.byType(CustomScrollView))
            .contains(tester.getCenter(latest)),
        isTrue,
      );
    },
  );

  testWidgets('history_skips_unknown_items_and_keeps_tool_rows', (
    tester,
  ) async {
    final machine = _Machine(
      [],
      history: (_) => ChatPageView(
        entries: [
          _row(1),
          const ChatRowView(
            cursor: 2,
            item: ChatItemView.unknown(kind: 'hologram'),
            truncated: false,
          ),
          const ChatRowView(
            cursor: 3,
            item: ChatItemView.toolCall(name: 'Bash', summary: 'ls'),
            truncated: false,
          ),
        ],
        resume: 3,
        session: 'fixture',
      ),
    );
    await _mount(tester, machine);
    expect(find.text('Message 1'), findsOneWidget);
    expect(find.text('Bash: ls'), findsOneWidget);
    expect(find.byType(ExpansionTile), findsOneWidget);
  });

  testWidgets('live_items_with_odd_roles_and_missing_fields_still_render', (
    tester,
  ) async {
    final updates = StreamController<ChatUpdateView>();
    addTearDown(updates.close);
    await _mount(
      tester,
      _Machine(
        [],
        history: (_) =>
            ChatPageView(entries: [_row(1)], resume: 1, session: 'fixture'),
      ),
      openChat: (_, _) async => ChatFeed(updates.stream, () async {}),
    );
    // Rust reads odd roles as assistant and missing fields as empty
    // (chat_update_reads_entries_like_history_rows); these are its results.
    updates.add(
      const ChatUpdateView.entry(
        ChatRowView(
          cursor: 2,
          item: ChatItemView.message(
            role: ChatRoleView.assistant,
            text: 'odd role',
          ),
          truncated: false,
        ),
      ),
    );
    updates.add(
      const ChatUpdateView.entry(
        ChatRowView(
          cursor: 3,
          item: ChatItemView.toolCall(name: '', summary: ''),
          truncated: false,
        ),
      ),
    );
    updates.add(
      const ChatUpdateView.entry(
        ChatRowView(
          cursor: 4,
          item: ChatItemView.unknown(kind: ''),
          truncated: false,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('Message 1'), findsOneWidget);
    expect(find.text('odd role'), findsOneWidget);
    expect(find.byType(ExpansionTile), findsOneWidget);
  });

  testWidgets('malformed_live_entry_is_skipped_and_feed_continues', (
    tester,
  ) async {
    final updates = StreamController<ChatUpdateView>();
    addTearDown(updates.close);
    await _mount(
      tester,
      _Machine(
        [],
        history: (_) =>
            ChatPageView(entries: [_row(1)], resume: 1, session: 'fixture'),
      ),
      openChat: (_, _) async => ChatFeed(updates.stream, () async {}),
    );
    updates.add(
      const ChatUpdateView.skipped(
        reason: 'decode:chat.subscribe:missing field',
      ),
    );
    updates.add(
      const ChatUpdateView.entry(
        ChatRowView(
          cursor: 2,
          item: ChatItemView.message(
            role: ChatRoleView.assistant,
            text: 'after bad row',
          ),
          truncated: false,
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.text('after bad row'), findsOneWidget);
    expect(find.text('Couldn’t open the conversation history'), findsNothing);
  });

  testWidgets('closed_live_feed_still_offers_reopening', (tester) async {
    final updates = StreamController<ChatUpdateView>();
    addTearDown(updates.close);
    await _mount(
      tester,
      _Machine(
        [],
        history: (_) =>
            ChatPageView(entries: [_row(1)], resume: 1, session: 'fixture'),
      ),
      openChat: (_, _) async => ChatFeed(updates.stream, () async {}),
    );
    updates.addError(AnyhowException('closed:connection reset'));
    await tester.pumpAndSettle();
    expect(find.text('Couldn’t open the conversation history'), findsOneWidget);
  });

  testWidgets('history_page_without_resume_shows_unavailable', (tester) async {
    final machine = _Machine(
      [],
      history: (_) => ChatPageView(entries: [_row(1)], session: 'fixture'),
    );
    await _mount(tester, machine);
    await _awaitView(
      tester,
      () => find
          .text('Couldn’t open the conversation history')
          .evaluate()
          .isNotEmpty,
    );
    expect(find.text('Message 1'), findsNothing);
  });

  testWidgets('partial chat write stays stopped until retry is chosen', (
    tester,
  ) async {
    final machine = _Machine(
      [],
      failure: const RpcFailure(-32008, 'terminal_input_write_failed'),
    );
    await _mount(tester, machine);
    await tester.enterText(find.byType(TextField), 'partially written');
    await tester.pump();
    await tester.tap(find.byTooltip('Send'));
    await tester.pumpAndSettle();
    expect(machine.calls.single.$2['confirm'], true);
    expect(find.text('Terminal write failed'), findsOneWidget);

    machine.failure = null;
    machine.goOffline();
    machine.goOnline();
    await tester.pumpAndSettle();
    expect(machine.calls, hasLength(1));
    await tester.tap(find.text('Terminal write failed'));
    await tester.pumpAndSettle();
    expect(
      find.text('Check the terminal for any delivered text before retrying.'),
      findsOneWidget,
    );
    await tester.tap(find.text('Retry message'));
    await tester.pumpAndSettle();
    expect(machine.calls, hasLength(2));
    expect(find.text('Terminal write failed'), findsNothing);
  });

  testWidgets('legacy empty chat reply stays in the outbox', (tester) async {
    final machine = _Machine(
      [],
      receipt: const ChatReplyView(confirmed: false),
    );
    await _mount(tester, machine);
    await tester.enterText(find.byType(TextField), 'possibly delivered');
    await tester.pump();
    await tester.tap(find.byTooltip('Send'));
    await tester.pumpAndSettle();

    expect(machine.calls.single.$1, 'chat.reply');
    expect(find.text('Delivery unconfirmed'), findsOneWidget);
    machine.goOffline();
    machine.goOnline();
    await tester.pumpAndSettle();
    expect(machine.calls, hasLength(1));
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
