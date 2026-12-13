import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/inbox/decision_review.dart';
import 'package:krill_app/inbox/inbox_badge.dart';
import 'package:krill_app/inbox/inbox_detail.dart';
import 'package:krill_app/inbox/inbox_screen.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/mobile/machines_store.dart';
import 'package:krill_app/mobile/mobile_home.dart';
import 'package:krill_app/mobile/session_list.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/push/android_push.dart';
import 'package:krill_app/push/push_service.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:krill_app/widgets/patch_view.dart';
import 'package:material_ui/material_ui.dart';

const _servers = [
  MachineInfo(id: 'a', name: 'Alpha', kind: MachineKind.remote, addresses: []),
  MachineInfo(id: 'b', name: 'Bravo', kind: MachineKind.remote, addresses: []),
];

class _Machine extends MachineState {
  _Machine(String title, {bool done = false, this.live = true})
    : item = {
        'id': 5,
        'kind': 'notice',
        'title': title,
        'body': 'Item body',
        'created_at': 1,
        if (done) 'done_at': 2,
      },
      super(watch: () => throw StateError('unexpected connection'));

  final JsonObject item;
  bool live;
  final events = StreamController<JsonObject>.broadcast();
  final calls = <String>[];
  InboxBadge? badge;

  @override
  InboxBadge? get inboxBadge => badge;

  @override
  Stream<JsonObject> get rawEvents => events.stream;

  @override
  ConnectionPhase get phase =>
      live ? ConnectionPhase.live : ConnectionPhase.reconnecting;

  @override
  Future<void> start() async {}

  void connect() {
    live = true;
    notifyListeners();
  }

  @override
  Future<JsonObject> call(String method, [JsonObject params = const {}]) async {
    calls.add(method);
    return switch (method) {
      'bots.inbox_list' => {
        'items': [
          if (item['done_at'] == null || params['include_done'] == true) item,
        ],
      },
      'bots.inbox_show' => {'item': item},
      'orch.decision_show' => {
        'decision': {
          'id': 3,
          'inbox_id': item['id'],
          'status': 'open',
          'title': item['title'],
          'items': [
            {'question': 'Which policy?', 'options': []},
          ],
          'answers': <String, dynamic>{},
        },
      },
      'wiki.list' => {'pages': []},
      'wiki.batch_show' => {
        'status': 'pending',
        'changes': [
          {
            'path': 'pages/example.md',
            'op': 'update',
            'reason': 'Update page',
            'diff': '@@ -1 +1 @@\n-old\n+${'long change ' * 20}',
          },
        ],
        'dismiss': [],
      },
      _ => throw StateError('unexpected RPC: $method'),
    };
  }

  @override
  void dispose() {
    badge?.dispose();
    unawaited(events.close());
    super.dispose();
  }
}

class _Push implements AndroidPush {
  final controller = StreamController<PushTap>.broadcast();

  @override
  PushService get service => _resolver;

  final _resolver = _PushResolver();

  @override
  Stream<PushTap> get taps => controller.stream;

  @override
  PushTap? takeInitialTap() => null;

  @override
  Future<void> requestPermissionOnce() async {}
}

class _PushResolver implements PushService {
  @override
  Future<TapTarget?> tapTarget(PushTap tap) async => switch (tap.term) {
    'd3' => const InboxTarget('a', decision: 3),
    'i5' => const InboxTarget('a', item: 5),
    _ => null,
  };

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

Future<Fleet> _fleet(_Machine a, _Machine b) async {
  final store = MachinesStore(
    list: () async => _servers,
    add: (_, _) async => throw StateError('unexpected pair'),
    forget: (_) async {},
  );
  await store.load();
  addTearDown(store.dispose);
  return Fleet(store: store, create: (machine) => machine.id == 'a' ? a : b);
}

Future<void> _mount(
  WidgetTester tester,
  Widget home, {
  bool zoomed = false,
}) async {
  await tester.pumpWidget(
    MaterialApp(
      localizationsDelegates: appLocalizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      builder: zoomed
          ? (context, child) => MediaQuery(
              data: MediaQuery.of(context).copyWith(
                textScaler: const TextScaler.linear(2),
                padding: const EdgeInsets.only(bottom: 32),
              ),
              child: child!,
            )
          : null,
      home: home,
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('appbar_inbox_button_shows_fleet_count', (tester) async {
    final a = _Machine('First');
    final b = _Machine('Second');
    final fleet = await _fleet(a, b);
    addTearDown(fleet.dispose);
    for (final machine in [a, b]) {
      machine.badge = InboxBadge(
        machine.call,
        const Stream.empty(),
        const Stream.empty(),
      );
    }
    await fleet.resume();
    await _mount(
      tester,
      SessionList(
        fleet: fleet,
        onOpen: (_) {},
        onMachines: () {},
        onSettings: () {},
      ),
    );
    final button = find.byTooltip('Inbox, 2 open items');
    expect(tester.getSize(button).shortestSide, greaterThanOrEqualTo(48));
    expect(find.text('2'), findsOneWidget);
    await tester.tap(button);
    await tester.pumpAndSettle();
    expect(find.byType(InboxScreen), findsOneWidget);
  });

  testWidgets('merges_machines_with_labels', (tester) async {
    final fleet = await _fleet(_Machine('First item'), _Machine('Second item'));
    addTearDown(fleet.dispose);
    await fleet.resume();
    await _mount(tester, InboxScreen(fleet: fleet));
    for (final (title, name) in [
      ('First item', 'Alpha'),
      ('Second item', 'Bravo'),
    ]) {
      expect(find.text(title), findsOneWidget);
      expect(find.textContaining(name), findsOneWidget);
    }
  });

  testWidgets('offline_machine_shows_single_row_others_listed', (tester) async {
    final offline = _Machine('Offline item', live: false);
    final fleet = await _fleet(_Machine('Live item'), offline);
    addTearDown(fleet.dispose);
    await fleet.resume();
    await _mount(tester, InboxScreen(fleet: fleet));
    expect(find.text('Bravo is offline'), findsOneWidget);
    expect(find.text('Live item'), findsOneWidget);
    expect(find.text('Offline item'), findsNothing);
    expect(offline.calls, isEmpty);
  });

  testWidgets('inbox_tap_waits_for_machine_then_opens_detail', (tester) async {
    final a = _Machine('Target item', live: false);
    final fleet = await _fleet(a, _Machine('Other item'));
    final push = _Push();
    addTearDown(push.controller.close);
    await _mount(
      tester,
      MobileSessions(
        store: fleet.store,
        deviceName: 'Phone',
        push: push,
        createFleet: () => fleet,
      ),
    );
    push.controller.add(const PushTap('abcdefghijklmnopqrstuv', 'i5'));
    await tester.pumpAndSettle();
    expect(find.byType(InboxScreen), findsNothing);
    a.connect();
    await tester.pumpAndSettle();
    expect(find.byType(InboxDetail), findsOneWidget);
    expect(find.text('Target item'), findsOneWidget);
  });

  testWidgets('tap_for_done_item_opens_list', (tester) async {
    final fleet = await _fleet(
      _Machine('Done item', done: true),
      _Machine('Open item'),
    );
    addTearDown(fleet.dispose);
    await fleet.resume();
    await _mount(
      tester,
      InboxScreen(fleet: fleet, open: const InboxTarget('a', item: 5)),
    );
    expect(find.text('Open item'), findsOneWidget);
    expect(find.text('Done item'), findsNothing);
    expect(find.byType(InboxDetail), findsNothing);
  });

  testWidgets('decision_tap_waits_for_machine_then_opens_detail', (
    tester,
  ) async {
    final a = _Machine('Target decision', live: false);
    a.item.addAll({'kind': 'decision', 'decision_id': 3});
    final fleet = await _fleet(a, _Machine('Other item'));
    final push = _Push();
    addTearDown(push.controller.close);
    await _mount(
      tester,
      MobileSessions(
        store: fleet.store,
        deviceName: 'Phone',
        push: push,
        createFleet: () => fleet,
      ),
    );
    push.controller.add(const PushTap('abcdefghijklmnopqrstuv', 'd3'));
    await tester.pumpAndSettle();
    expect(find.byType(InboxScreen), findsNothing);
    a.connect();
    await tester.pumpAndSettle();
    expect(find.byType(DecisionReview), findsOneWidget);
    expect(find.text('1. Which policy?'), findsOneWidget);
  });

  testWidgets('decision_tap_for_done_item_opens_list', (tester) async {
    final a = _Machine('Done decision', done: true);
    a.item.addAll({'kind': 'decision', 'decision_id': 3});
    final fleet = await _fleet(a, _Machine('Open item'));
    addTearDown(fleet.dispose);
    await fleet.resume();
    await _mount(
      tester,
      InboxScreen(fleet: fleet, open: const InboxTarget('a', decision: 3)),
    );
    expect(find.text('Open item'), findsOneWidget);
    expect(find.byType(DecisionReview), findsNothing);
    expect(a.calls, isNot(contains('orch.decision_show')));
  });

  testWidgets('no_bottom_navigation_bar', (tester) async {
    final a = _Machine('First');
    final b = _Machine('Second');
    final fleet = await _fleet(a, b);
    addTearDown(fleet.dispose);
    await fleet.resume();
    await _mount(tester, InboxScreen(fleet: fleet));
    expect(
      tester.widget<Scaffold>(find.byType(Scaffold)).bottomNavigationBar,
      isNull,
    );
    await tester.tap(find.text('Wiki'));
    await tester.pumpAndSettle();
    expect(find.byType(ChoiceChip), findsNothing);
    expect(a.calls, contains('wiki.list'));
    expect(b.calls, isNot(contains('wiki.list')));
  });

  testWidgets('closing_screen_disposes_models', (tester) async {
    final a = _Machine('First');
    final b = _Machine('Second');
    final fleet = await _fleet(a, b);
    addTearDown(fleet.dispose);
    await fleet.resume();
    await _mount(tester, InboxScreen(fleet: fleet));
    await tester.tap(find.text('Wiki'));
    await tester.pumpAndSettle();
    expect(a.events.hasListener, isTrue);
    expect(b.events.hasListener, isTrue);
    expect(a.calls, contains('wiki.list'));
    await tester.pumpWidget(const SizedBox.shrink());
    expect(a.events.hasListener, isFalse);
    expect(b.events.hasListener, isFalse);
  });

  testWidgets('phone_review_wraps_patch_and_keeps_actions_above_safe_area', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final a = _Machine('Wiki proposal');
    a.item.addAll({'kind': 'wiki_batch', 'wiki_batch': 42});
    final b = _Machine('Other item');
    final fleet = await _fleet(a, b);
    addTearDown(fleet.dispose);
    await fleet.resume();
    await _mount(tester, InboxScreen(fleet: fleet), zoomed: true);
    await tester.tap(find.text('Wiki'));
    await tester.pumpAndSettle();
    expect(find.byType(ChoiceChip), findsNothing);
    expect(a.calls, contains('wiki.list'));
    expect(b.calls, isNot(contains('wiki.list')));
    await tester.tap(
      find.descendant(
        of: find.byWidgetPredicate((widget) => widget is SegmentedButton),
        matching: find.text('Inbox'),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('Wiki proposal'));
    await tester.pumpAndSettle();
    expect(tester.widget<PatchView>(find.byType(PatchView)).wrap, isTrue);
    final apply = find.widgetWithText(FilledButton, 'Apply 1');
    expect(tester.getBottomRight(apply).dy, lessThanOrEqualTo(608));
    expect(tester.getSize(apply).height, greaterThanOrEqualTo(48));
    expect(tester.takeException(), isNull);
  });
}
