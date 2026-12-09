import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/mobile/first_connection.dart';
import 'package:krill_app/mobile/machines_store.dart';
import 'package:krill_app/mobile/mobile_home.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:material_ui/material_ui.dart';

const _remote = MachineInfo(
  id: 'remote',
  name: 'Server',
  kind: MachineKind.remote,
  addresses: [],
);
const _local = MachineInfo(
  id: 'local',
  name: 'This computer',
  kind: MachineKind.local,
  addresses: [],
);
const _uri = 'krill://pair?v=1';

MachinesStore _store({
  List<MachineInfo> entries = const [],
  Future<MachineInfo> Function(String uri, String device)? pair,
}) {
  final machines = [...entries];
  return MachinesStore(
    list: () async => machines,
    add: (uri, device) async {
      final machine = pair == null ? _remote : await pair(uri, device);
      machines.add(machine);
      return machine;
    },
    forget: (id) async => machines.removeWhere((machine) => machine.id == id),
  );
}

Widget _app(Widget home) => MaterialApp(
  locale: const Locale('ko'),
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: home,
);

Widget _home(MachinesStore store) => MobileHome(
  store: store,
  deviceName: 'Test phone',
  sessions: (_) => const Text('에이전트'),
);

void _clipboard(WidgetTester tester, String value) {
  var text = value;
  tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
    SystemChannels.platform,
    (message) async {
      if (message.method == 'Clipboard.getData') return {'text': text};
      if (message.method == 'Clipboard.setData') {
        text = (message.arguments as Map)['text'] as String;
      }
      return null;
    },
  );
  addTearDown(() {
    tester.binding.defaultBinaryMessenger.setMockMethodCallHandler(
      SystemChannels.platform,
      null,
    );
  });
}

void main() {
  testWidgets('first_run_shows_m5_else_m1', (tester) async {
    await tester.pumpWidget(_app(_home(_store())));
    await tester.pumpAndSettle();
    expect(find.byType(FirstConnection), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpWidget(_app(_home(_store(entries: [_remote]))));
    await tester.pumpAndSettle();
    expect(find.text('에이전트'), findsOneWidget);
  });

  testWidgets('pair_errors_map_to_copy', (tester) async {
    const cases = [
      (null, '이 QR은 krill 연결 코드가 아니에요'),
      (PairingErrorCode.invalidUri, '이 QR은 krill 연결 코드가 아니에요'),
      (PairingErrorCode.expired, '연결 코드가 만료됐어요. 컴퓨터에서 새로 만들어 주세요'),
      (PairingErrorCode.unknownOffer, '연결 코드가 만료됐어요. 컴퓨터에서 새로 만들어 주세요'),
      (PairingErrorCode.used, '이미 쓴 연결 코드예요'),
      (PairingErrorCode.rateLimited, '시도가 너무 많아요. 새 코드를 만들어 주세요'),
      (PairingErrorCode.invalidDeviceName, '기기 이름을 확인하고 다시 시도해 주세요'),
      (PairingErrorCode.unreachable, '컴퓨터에 연결하지 못했어요. 같은 네트워크인지 확인해 주세요'),
    ];
    for (final (reason, message) in cases) {
      _clipboard(tester, reason == null ? 'https://example.test' : _uri);
      final store = _store(
        pair: (uri, name) async {
          throw PairingError(code: reason!);
        },
      );
      await tester.pumpWidget(_app(_home(store)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('주소 붙여넣기'));
      await tester.pumpAndSettle();
      expect(find.text(message), findsOneWidget);
      expect(find.text('다시 시도'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    }
  });

  testWidgets('paste_uri_pairs_and_navigates_to_m1', (tester) async {
    _clipboard(tester, ' $_uri ');
    final store = _store(
      pair: (uri, name) async {
        expect(uri, _uri);
        expect(name, 'Test phone');
        return _remote;
      },
    );
    await tester.pumpWidget(_app(_home(store)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('주소 붙여넣기'));
    await tester.pumpAndSettle();
    expect(find.text('에이전트'), findsOneWidget);
    expect((await Clipboard.getData(Clipboard.kTextPlain))?.text, '');
  });

  testWidgets('failed paste clears the code only when clipboard is unchanged', (
    tester,
  ) async {
    for (final replacement in [null, 'copied during pairing']) {
      _clipboard(tester, ' $_uri ');
      final pairing = Completer<MachineInfo>();
      final store = _store(pair: (_, _) => pairing.future);
      addTearDown(store.dispose);
      await tester.pumpWidget(_app(_home(store)));
      await tester.pumpAndSettle();
      await tester.tap(find.text('주소 붙여넣기'));
      await tester.pump();
      expect((await Clipboard.getData(Clipboard.kTextPlain))?.text, ' $_uri ');
      if (replacement != null) {
        await Clipboard.setData(ClipboardData(text: replacement));
      }

      pairing.completeError(const PairingError(code: PairingErrorCode.expired));
      await tester.pumpAndSettle();
      expect(
        (await Clipboard.getData(Clipboard.kTextPlain))?.text,
        replacement ?? '',
      );
      expect(find.text('연결 코드가 만료됐어요. 컴퓨터에서 새로 만들어 주세요'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
    }
  });

  test('local_machine_hidden_on_mobile', () async {
    final store = _store(entries: [_local, _remote]);
    addTearDown(store.dispose);
    await store.load();
    expect(store.machines, [_remote]);
  });

  test('pairing reloads the registry and drops the replaced machine', () async {
    var entries = [_remote];
    const replacement = MachineInfo(
      id: 'replacement',
      name: 'Server',
      kind: MachineKind.remote,
      addresses: [],
    );
    final store = MachinesStore(
      list: () async => entries,
      add: (uri, device) async {
        entries = [replacement];
        return replacement;
      },
      forget: (id) async {},
    );
    addTearDown(store.dispose);
    await store.load();
    await store.pair(_uri, 'Phone');
    expect(store.machines, [replacement]);
  });
}
