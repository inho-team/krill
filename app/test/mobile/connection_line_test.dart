import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/mobile/connection_line.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/mobile/machines_store.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:krill_app/src/rust/api/watch.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_machine_watch.dart';

void main() {
  testWidgets('renders watch retry states and forwards reconnect events', (
    tester,
  ) async {
    final network = StreamController<void>.broadcast();
    final store = MachinesStore(
      list: () async => const [
        MachineInfo(
          id: 'host',
          name: 'Host',
          kind: MachineKind.remote,
          addresses: [],
        ),
      ],
      add: (_, _) async => throw StateError('unexpected pair'),
      forget: (_) async {},
    );
    final watches = <FakeMachineWatch>[];
    final fleet = Fleet(
      store: store,
      networkChanges: network.stream,
      create: (_) => MachineState(
        watch: () {
          final watch = FakeMachineWatch();
          watches.add(watch);
          return watch;
        },
      ),
    );
    await store.load();
    await fleet.resume();
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('en'),
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: ListenableBuilder(
            listenable: fleet,
            builder: (_, _) => ConnectionLine(fleet: fleet),
          ),
        ),
      ),
    );
    expect(find.text('Host · Connecting…'), findsOneWidget);
    final watch = watches.single;
    watch.emit(_retryState(waiting: true));
    await tester.pumpAndSettle();
    expect(find.text('Host · Waiting to retry'), findsOneWidget);
    await tester.tap(find.byTooltip('Reconnect'));
    expect(watch.reconnects, 1);

    watch.emit(_retryState(waiting: false));
    await tester.pumpAndSettle();
    expect(find.text('Host · Reconnecting…'), findsOneWidget);
    expect(find.byTooltip('Reconnect'), findsNothing);
    network.add(null);
    await tester.pump();
    expect(watch.reconnects, 2);
    await fleet.resume();
    expect(watch.reconnects, 3);

    fleet.pause();
    network.add(null);
    await tester.pump();
    expect(watch.reconnects, 3);
    expect(watch.closed, isTrue);
    await fleet.resume();
    expect(watches, hasLength(2));
    await tester.pump();
    expect(find.text('Host · Connecting…'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    fleet.dispose();
    store.dispose();
    await network.close();
  });
}

WatchUpdate _retryState({required bool waiting}) => WatchUpdate.state(
  WatchSnapshot(
    generation: BigInt.zero,
    phase: WatchPhase.reconnecting,
    waitingToRetry: waiting,
    terms: const [],
  ),
);
