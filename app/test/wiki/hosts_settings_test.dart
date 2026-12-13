import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/mobile/hosts_settings.dart';
import 'package:krill_app/src/rust/api/watch/event.dart';
import 'package:krill_app/src/rust/api/wiki_share.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_rpc.dart';

void main() {
  late FakeRpc rpc;
  late StreamController<WatchEvent> events;
  late int loads;
  setUp(() {
    rpc = FakeRpc();
    events = StreamController.broadcast();
    loads = 0;
  });
  tearDown(() async {
    await rpc.events.close();
    await events.close();
  });

  Future<void> open(
    WidgetTester tester, {
    bool curator = false,
    bool listenerOff = false,
    bool localPairing = false,
  }) async {
    tester.view.physicalSize = const Size(440, 900);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.pumpWidget(
      MaterialApp(
        locale: const Locale('ko'),
        supportedLocales: AppLocalizations.supportedLocales,
        localizationsDelegates: appLocalizationsDelegates,
        home: HostsSettings(
          call: rpc.call,
          events: events.stream,
          machineId: 'fixture',
          load: () async {
            loads++;
            return HostsView(
              listenerOff: listenerOff,
              pairing: localPairing ? HostPairing.local : HostPairing.cli,
              canOffer: localPairing && !listenerOff,
              canTakeover: !curator,
              hosts: [
                HostRow(
                  id: 'self',
                  name: 'Replica',
                  curator: curator,
                  listener: listenerOff
                      ? HostListener.disabled
                      : HostListener.enabled,
                  canRemove: false,
                  canHandover: false,
                ),
                HostRow(
                  id: 'peer',
                  name: 'Laptop',
                  curator: !curator,
                  listener: HostListener.unknown,
                  syncMinutes: 3,
                  offlineDays: 2,
                  canRemove: curator,
                  canHandover: curator,
                ),
              ],
            );
          },
          qr: (_) async => HostQr(width: 1, dark: Uint8List.fromList([1])),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  testWidgets('shows_curator_listener_and_last_sync', (tester) async {
    await open(tester, listenerOff: true);
    expect(find.text('Laptop'), findsOneWidget);
    expect(find.text('정리 담당'), findsOneWidget);
    expect(find.textContaining('리스너 꺼짐'), findsOneWidget);
    expect(find.textContaining('3분 전 동기화'), findsOneWidget);
    expect(find.textContaining('2일째 연결 안 됨'), findsOneWidget);
    expect(find.textContaining('krill remote enable'), findsOneWidget);
  });

  testWidgets('remote_pairing_explains_local_cli', (tester) async {
    await open(tester);
    await tester.tap(find.text('호스트 더하기'));
    await tester.pumpAndSettle();
    expect(find.textContaining('krill host offer'), findsOneWidget);
    expect(find.textContaining('krill host join'), findsOneWidget);
    expect(rpc.calls, isEmpty);
  });

  testWidgets('local_offer_shows_qr_and_copies_uri', (tester) async {
    const uri = 'krill://fixture';
    rpc.reply('hosts.offer', (_) => {'uri': uri});
    Object? clipboard;
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.setData') clipboard = call.arguments;
      return null;
    });
    addTearDown(
      () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
    );
    await open(tester, localPairing: true);
    await tester.tap(find.text('호스트 더하기'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('페어링 URI 발급'));
    await tester.pumpAndSettle();
    expect(find.bySemanticsLabel('호스트 페어링 QR 코드'), findsOneWidget);
    await tester.tap(find.text('URI 복사'));
    await tester.pumpAndSettle();
    expect(clipboard, {'text': uri});
  });

  testWidgets('curator_can_handover_and_remove', (tester) async {
    rpc.reply('wiki.curator_handover', (_) => {});
    rpc.reply('hosts.remove', (_) => {});
    await open(tester, curator: true);
    await tester.tap(find.text('담당 바꾸기'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, '담당 바꾸기'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('빼기'));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, '빼기'));
    await tester.pumpAndSettle();
    expect(rpc.calls.map((call) => call.$1), [
      'wiki.curator_handover',
      'hosts.remove',
    ]);
    expect(rpc.calls.first.$2, {'to': 'peer', 'drop_pending': false});
    expect(rpc.calls.last.$2, {'name': 'Laptop'});
  });

  testWidgets('takeover_requires_explicit_confirmation', (tester) async {
    rpc.reply('wiki.curator_takeover', (_) => {});
    await open(tester);
    await tester.tap(find.text('강제 넘겨받기'));
    await tester.pumpAndSettle();
    expect(rpc.calls, isEmpty);
    await tester.tap(find.widgetWithText(FilledButton, '강제 넘겨받기'));
    await tester.pumpAndSettle();
    final (method, params) = rpc.calls.single;
    expect(method, 'wiki.curator_takeover');
    expect(params, {'confirm': true});
  });

  testWidgets('share_events_reload_and_other_events_do_not', (tester) async {
    await open(tester);
    expect(loads, 1);
    events.add(const WatchEvent.hostsChanged());
    await tester.pumpAndSettle();
    events.add(const WatchEvent.wikiSynced());
    await tester.pumpAndSettle();
    events.add(const WatchEvent.wiki(batch: 4));
    await tester.pumpAndSettle();
    events.add(const WatchEvent.inbox(id: 1));
    await tester.pumpAndSettle();
    expect(loads, 4);
  });
}
