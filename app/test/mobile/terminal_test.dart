import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/mobile/compose_sheet.dart';
import 'package:krill_app/mobile/key_bar.dart';
import 'package:krill_app/mobile/policy_sheet.dart';
import 'package:krill_app/mobile/terminal_screen.dart';
import 'package:krill_app/src/rust/api/terminal.dart';
import 'package:krill_app/terminal/terminal_pane.dart';
import 'package:material_ui/material_ui.dart';

Widget _app(Widget home) => MaterialApp(
  localizationsDelegates: appLocalizationsDelegates,
  supportedLocales: AppLocalizations.supportedLocales,
  home: Scaffold(body: home),
);

class _Port implements TerminalPort {
  final output = StreamController<List<int>>();
  bool detached = false;

  @override
  Future<AttachInfo> info() async => AttachInfo(
    replayBytes: BigInt.zero,
    liveStart: BigInt.from(50),
    lost: false,
  );

  @override
  Stream<OutputBatch> read() => output.stream.map(
    (bytes) => OutputBatch(bytes: Uint8List.fromList(bytes)),
  );

  @override
  void consume(int bytes) {}

  @override
  void resize(int cols, int rows) {}

  @override
  void write(List<int> bytes) {}

  @override
  Future<void> detach() async {
    detached = true;
    unawaited(output.close());
  }
}

void main() {
  test('ctrl_sticky_once_then_lock', () {
    final keys = MobileModifiers();
    keys.toggleCtrl();
    expect(keys.take(), (true, false));
    expect(keys.take(), (false, false));
    keys.toggleCtrl();
    keys.toggleCtrl();
    expect(keys.take(), (true, false));
    expect(keys.take(), (true, false));
    keys.toggleCtrl();
    expect(keys.take(), (false, false));
  });

  testWidgets('compose_sheet_sends_paste_then_enter', (tester) async {
    final sent = <String>[];
    await tester.pumpWidget(
      _app(
        ComposeSheet(
          onPaste: (text) => sent.add('paste:$text'),
          onEnter: () => sent.add('enter'),
        ),
      ),
    );
    await tester.enterText(find.byType(TextField), 'one\ntwo');
    await tester.pump();
    await tester.tap(find.text('Paste and Enter'));
    await tester.pumpAndSettle();
    expect(sent, ['paste:one\ntwo', 'enter']);
  });

  testWidgets('policy_sheet_sets_session_policy', (tester) async {
    final choices = <int?>[];
    await tester.pumpWidget(
      _app(
        PolicySheet(
          selected: 5,
          onChange: (value) async => choices.add(value),
          onDefault: () {},
        ),
      ),
    );
    await tester.tap(find.text('Restore after 30 minutes'));
    await tester.pumpAndSettle();
    expect(choices, [30]);
  });

  testWidgets('background_detaches_and_resume_reattaches', (tester) async {
    final resumes = <BigInt?>[];
    final ports = <_Port>[];
    await tester.pumpWidget(
      _app(
        TerminalPane(
          session: null,
          termId: 1,
          phone: true,
          connector: (id, cols, rows, resume) async {
            resumes.add(resume);
            final port = _Port();
            ports.add(port);
            return port;
          },
        ),
      ),
    );
    await tester.pumpAndSettle();
    ports.single.output.add(utf8.encode('hello'));
    await tester.pump();
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
    await tester.pumpAndSettle();
    expect(ports.single.detached, isTrue);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.hidden);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.inactive);
    tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
    await tester.pumpAndSettle();
    expect(resumes, [null, BigInt.from(55)]);
  });

  test('pinch_changes_font_within_bounds', () {
    final size = PhoneTextSize();
    size.scale(13, 3);
    expect(size.value, 24);
    size.scale(24, .1);
    expect(size.value, 9);
    size.dispose();
  });
}
