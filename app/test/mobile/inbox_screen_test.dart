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
import 'package:krill_app/push/android_push.dart';
import 'package:krill_app/push/push_service.dart';
import 'package:krill_app/src/rust/api/inbox/views.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:krill_app/src/rust/api/session.dart';
import 'package:krill_app/src/rust/api/watch/event.dart';
import 'package:krill_app/src/rust/api/wiki/views.dart';
import 'package:krill_app/widgets/patch_view.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_inbox.dart';
import '../support/fake_session.dart';

const _servers = [
  MachineInfo(id: 'a', name: 'Alpha', kind: MachineKind.remote, addresses: []),
  MachineInfo(id: 'b', name: 'Bravo', kind: MachineKind.remote, addresses: []),
];

class _Machine extends MachineState {
  _Machine(String title, {bool done = false, this.live = true})
    : item = InboxItemView(
        id: 5,
        kind: 'notice',
        title: title,
        body: 'Item body',
        createdAt: 1,
        doneAt: done ? 2 : null,
      ),
      super(watch: () => throw StateError('unexpected connection')) {
    fake
      ..reply<InboxListView>(
        #inboxList,
        (call) => inboxList([
          if (item.doneAt == null || call.namedArguments[#includeDone] == true)
            item,
        ]),
      )
      ..reply<int>(#inboxOpenCount, (_) => item.doneAt == null ? 1 : 0)
      ..reply<InboxItemView>(#inboxShow, (_) => item)
      ..reply<DecisionView>(
        #decisionShow,
        (_) => decisionView(
          title: item.title,
          inboxId: item.id,
          items: [decisionItem('Which policy?')],
        ),
      )
      ..reply<WikiListView>(#wikiList, (_) => const WikiListView(pages: []))
      ..reply<WikiBatchView>(
        #wikiBatchShow,
        (_) => wikiBatch(
          changes: [
            wikiChange(
              'pages/example.md',
              decision: null,
              reason: 'Update page',
              diff: '@@ -1 +1 @@\n-old\n+${'long change ' * 20}',
            ),
          ],
        ),
      );
  }

  InboxItemView item;
  bool live;
  final fake = FakeSession();
  final eventController = StreamController<WatchEvent>.broadcast();
  InboxBadge? badge;

  /// Names of the typed calls made so far, oldest first.
  List<Symbol> get calls => [for (final call in fake.calls) call.memberName];

  /// Turns the item into a review of another kind.
  void become(String kind, {int? decisionId, int? wikiBatch}) {
    item = InboxItemView(
      id: item.id,
      kind: kind,
      title: item.title,
      body: item.body,
      createdAt: item.createdAt,
      doneAt: item.doneAt,
      decisionId: decisionId,
      wikiBatch: wikiBatch,
    );
  }

  @override
  InboxBadge? get inboxBadge => badge;

  @override
  Stream<WatchEvent> get events => eventController.stream;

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
  Future<T> rpc<T>(Future<T> Function(Session session) body) => body(fake);

  @override
  void dispose() {
    badge?.dispose();
    unawaited(eventController.close());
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
        machine.rpc,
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
    a.become('decision', decisionId: 3);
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
    a.become('decision', decisionId: 3);
    final fleet = await _fleet(a, _Machine('Open item'));
    addTearDown(fleet.dispose);
    await fleet.resume();
    await _mount(
      tester,
      InboxScreen(fleet: fleet, open: const InboxTarget('a', decision: 3)),
    );
    expect(find.text('Open item'), findsOneWidget);
    expect(find.byType(DecisionReview), findsNothing);
    expect(a.calls, isNot(contains(#decisionShow)));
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
    expect(a.calls, contains(#wikiList));
    expect(b.calls, isNot(contains(#wikiList)));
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
    expect(a.eventController.hasListener, isTrue);
    expect(b.eventController.hasListener, isTrue);
    expect(a.calls, contains(#wikiList));
    await tester.pumpWidget(const SizedBox.shrink());
    expect(a.eventController.hasListener, isFalse);
    expect(b.eventController.hasListener, isFalse);
  });

  testWidgets('phone_review_wraps_patch_and_keeps_actions_above_safe_area', (
    tester,
  ) async {
    await tester.binding.setSurfaceSize(const Size(320, 640));
    addTearDown(() => tester.binding.setSurfaceSize(null));
    final a = _Machine('Wiki proposal');
    a.become('wiki_batch', wikiBatch: 42);
    final b = _Machine('Other item');
    final fleet = await _fleet(a, b);
    addTearDown(fleet.dispose);
    await fleet.resume();
    await _mount(tester, InboxScreen(fleet: fleet), zoomed: true);
    await tester.tap(find.text('Wiki'));
    await tester.pumpAndSettle();
    expect(find.byType(ChoiceChip), findsNothing);
    expect(a.calls, contains(#wikiList));
    expect(b.calls, isNot(contains(#wikiList)));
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
