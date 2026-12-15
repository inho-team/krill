import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/mobile/fleet.dart';
import 'package:krill_app/mobile/machines_store.dart';
import 'package:krill_app/mobile/terminal_screen.dart';
import 'package:krill_app/mobile/terminal_settings.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:krill_app/src/rust/api/session.dart' show Session;
import 'package:krill_app/src/rust/api/term_size.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_session.dart';

class _Machine extends MachineState {
  _Machine(this.minutes, {this.readGate, this.firstWriteGate})
    : super(watch: () => throw StateError('fixture')) {
    _fake
      ..reply<void>(#termSizeSetPolicy, (call) async {
        final policy = call.namedArguments[#policy] as SizePolicyView?;
        writes.add({
          'policy': {'restore_after_minutes': policy?.restoreAfterMinutes},
        });
        if (writes.length == 1) await firstWriteGate;
        minutes = policy?.restoreAfterMinutes;
        return null;
      })
      ..reply<SizePolicyView>(#termSizePolicy, (call) async {
        await readGate;
        return SizePolicyView(restoreAfterMinutes: minutes);
      });
  }

  final _fake = FakeSession();
  int? minutes;
  final Future<void>? readGate;
  final Future<void>? firstWriteGate;
  final writes = <JsonObject>[];

  @override
  ConnectionPhase get phase => ConnectionPhase.live;

  @override
  Future<void> start() async {}

  @override
  Future<T> rpc<T>(Future<T> Function(Session session) body) => body(_fake);
}

Future<PhoneTextSize> _mount(
  WidgetTester tester,
  List<_Machine> machines,
) async {
  final store = MachinesStore(
    list: () async => [
      for (final (index, name) in [
        'Alpha',
        'Bravo',
      ].take(machines.length).indexed)
        MachineInfo(
          id: index.toString(),
          name: name,
          kind: MachineKind.remote,
          addresses: const [],
        ),
    ],
    add: (uri, device) async => throw StateError('fixture'),
    forget: (id) async {},
  );
  await store.load();
  final fleet = Fleet(
    store: store,
    create: (machine) => machines[int.parse(machine.id)],
  );
  await fleet.resume();
  final size = PhoneTextSize();
  addTearDown(() {
    fleet.dispose();
    store.dispose();
    size.dispose();
  });
  await tester.pumpWidget(
    MaterialApp(
      localizationsDelegates: appLocalizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: TerminalSettings(fleet: fleet, textSize: size),
    ),
  );
  await tester.pumpAndSettle();
  return size;
}

void main() {
  testWidgets('default_policy_per_machine_saved', (tester) async {
    final alpha = _Machine(5);
    final bravo = _Machine(30);
    await _mount(tester, [alpha, bravo]);
    await tester.ensureVisible(find.text('Restore after 1 minute').first);
    await tester.tap(find.text('Restore after 1 minute').first);
    await tester.pumpAndSettle();
    expect(alpha.writes, [
      {
        'policy': {'restore_after_minutes': 1},
      },
    ]);
    expect(bravo.writes, isEmpty);
  });

  testWidgets('nonstandard_default_shown_read_only', (tester) async {
    final alpha = _Machine(9);
    await _mount(tester, [alpha]);
    final custom = find.widgetWithText(ListTile, 'Restore after 9 minutes');
    await tester.ensureVisible(custom);
    expect(tester.widget<ListTile>(custom).onTap, isNull);
    expect(alpha.writes, isEmpty);
  });

  testWidgets('policy choices made during a read or write are sent', (
    tester,
  ) async {
    final read = Completer<void>();
    final write = Completer<void>();
    final machine = _Machine(
      30,
      readGate: read.future,
      firstWriteGate: write.future,
    );
    await _mount(tester, [machine]);
    await tester.tap(find.text('Restore after 1 minute'));
    expect(machine.writes, isEmpty);

    read.complete();
    await tester.pumpAndSettle();
    expect(machine.writes, hasLength(1));
    await tester.tap(find.text('Restore after 5 minutes'));
    write.complete();
    await tester.pumpAndSettle();
    expect(machine.writes, [
      {
        'policy': {'restore_after_minutes': 1},
      },
      {
        'policy': {'restore_after_minutes': 5},
      },
    ]);
    expect(machine.minutes, 5);
  });

  testWidgets('text_size_reflects_pinch_value', (tester) async {
    final size = await _mount(tester, []);
    expect(find.text('13pt'), findsOneWidget);
    size.scale(13, 2);
    await tester.pumpAndSettle();
    expect(find.text('24pt'), findsOneWidget);
  });
}
