import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/mobile/connection_line.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/mobile/machines_store.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:krill_app/src/rust/api/session.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  testWidgets('network changes and foreground resume reset mobile backoff', (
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
    var opens = 0;
    final networkRetry = Completer<Session>();
    final fleet = Fleet(
      store: store,
      networkChanges: network.stream,
      create: (_) => MachineState(
        adaptiveRetry: true,
        open: () async {
          if (++opens == 4) return networkRetry.future;
          throw Exception('offline');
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
    final waiting = find.text('Host · Waiting to retry');
    expect(waiting, findsOneWidget);
    await tester.pump(const Duration(seconds: 1));
    await tester.pump(const Duration(seconds: 2));
    expect(opens, 3);

    network.add(null);
    await tester.pump();
    expect(opens, 4);
    await tester.pump();
    expect(find.text('Host · Reconnecting…'), findsOneWidget);
    expect(find.byTooltip('Reconnect'), findsNothing);
    network.add(null);
    await tester.pump();
    expect(opens, 4);
    networkRetry.completeError(Exception('offline'));
    await tester.pump();
    await tester.pump();
    expect(waiting, findsOneWidget);
    await tester.pump(const Duration(seconds: 1));
    expect(opens, 5);

    fleet.pause();
    network.add(null);
    await tester.pump(const Duration(seconds: 60));
    expect(opens, 5);
    await fleet.resume();
    expect(opens, 6);
    await tester.pump(const Duration(seconds: 1));
    expect(opens, 7);

    await tester.pumpWidget(const SizedBox.shrink());
    fleet.dispose();
    store.dispose();
    await network.close();
  });
}
