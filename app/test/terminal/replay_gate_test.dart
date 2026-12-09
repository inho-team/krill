import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/src/rust/api/session.dart';
import 'package:krill_app/src/rust/api/terminal.dart';
import 'package:krill_app/terminal/replay_gate.dart';
import 'package:krill_app/terminal/terminal_pane.dart';
import 'package:xterm_plus/xterm_plus.dart' show TerminalView;

void main() {
  test('replay_gate_switches_after_replay_bytes', () {
    final gate = ReplayGate(7)..consumed(4);
    expect(gate.replaying, isTrue);
    gate.consumed(3);
    expect(gate.replaying, isFalse);
    gate.consumed(9);
    expect(gate.replaying, isFalse);
  });

  testWidgets('replay_answers_are_not_sent', (tester) async {
    final port = _Port(replay: 4);
    await _showPane(tester, (_, _, _, _) async => port);

    port.output.add(utf8.encode('\x1b[6n'));
    await tester.pump();
    expect(port.input, isEmpty);

    port.output.add(utf8.encode('\x1b[6n'));
    await tester.pump();
    expect(port.input.single, matches(r'^\x1b\[\d+;\d+R$'));
  });

  testWidgets('keys_during_replay_are_sent_after', (tester) async {
    final port = _Port(replay: 5);
    await _showPane(tester, (_, _, _, _) async => port);
    final terminal = tester.widget<TerminalView>(find.byType(TerminalView));

    terminal.terminal.textInput('first');
    port.output.add(utf8.encode('01'));
    await tester.pump();
    terminal.terminal.textInput('second');
    expect(port.input, isEmpty);

    port.output.add(utf8.encode('234live'));
    await tester.pump();
    expect(port.input, ['first', 'second']);
  });

  testWidgets('pane_reconnects_with_resume', (tester) async {
    final port = _Port(replay: 4, liveStart: 30);
    final resumed = _Port(liveStart: 33);
    final offsets = <BigInt?>[];
    await _showPane(tester, (_, _, _, resume) async {
      offsets.add(resume);
      return offsets.length == 1 ? port : resumed;
    });
    final terminal = tester.widget<TerminalView>(find.byType(TerminalView));
    port.output.add(utf8.encode('tailabc'));
    await tester.pump();
    unawaited(port.output.close());
    await tester.pump();
    expect(find.text('Reconnecting…'), findsOneWidget);
    await tester.pump(const Duration(milliseconds: 999));
    expect(offsets, [null]);
    await tester.pump(const Duration(milliseconds: 1));
    await tester.pump();
    expect(offsets, [null, BigInt.from(33)]);
    expect(find.text('Reconnecting…'), findsNothing);
    expect(terminal.terminal.buffer.lines[0].getText().trim(), 'tailabc');
  });

  testWidgets('failed_typeahead_flush_does_not_read_the_old_port', (
    tester,
  ) async {
    final opening = Completer<TerminalPort>();
    final port = _Port(failWrite: true);
    await _showPane(tester, (_, _, _, _) => opening.future);
    final terminal = tester.widget<TerminalView>(find.byType(TerminalView));
    terminal.terminal.textInput('queued');
    opening.complete(port);
    await tester.pump();
    expect(port.reads, 0);
    await tester.pump();
    expect(find.text('Reconnecting…'), findsOneWidget);
    await tester.pumpWidget(const KrillApp());
  });

  testWidgets('reconnect_delay_buffers_typeahead', (tester) async {
    final first = _Port();
    final resumed = _Port(replay: 3);
    var connects = 0;
    await _showPane(
      tester,
      (_, _, _, _) async => connects++ == 0 ? first : resumed,
    );
    final terminal = tester.widget<TerminalView>(find.byType(TerminalView));

    unawaited(first.output.close());
    await tester.pump();
    terminal.terminal.textInput('during the delay');
    await tester.pump(const Duration(seconds: 1));
    terminal.terminal.textInput('during replay');
    expect(resumed.input, isEmpty);

    resumed.output.add(utf8.encode('old'));
    await tester.pump();
    expect(resumed.input, ['during the delay', 'during replay']);
  });
}

Future<void> _showPane(WidgetTester tester, TerminalConnector connect) async {
  await tester.pumpWidget(
    KrillApp(
      home: TerminalPane(
        session: _UnusedSession(),
        termId: 7,
        connector: connect,
      ),
    ),
  );
  await tester.pump();
}

class _UnusedSession implements Session {
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Port implements TerminalPort {
  _Port({this.replay = 0, this.liveStart = 0, this.failWrite = false});

  final bool failWrite;
  int reads = 0;
  final int replay;
  final int liveStart;
  final output = StreamController<List<int>>();
  final input = <String>[];

  @override
  Future<AttachInfo> info() async => AttachInfo(
    replayBytes: BigInt.from(replay),
    liveStart: BigInt.from(liveStart),
    lost: false,
  );

  @override
  Stream<List<int>> read() {
    reads++;
    return output.stream;
  }

  @override
  void resize(int cols, int rows) {}

  @override
  void write(List<int> bytes) {
    if (failWrite) throw Exception('attachment closed');
    input.add(utf8.decode(bytes));
  }

  @override
  Future<void> detach() => output.close();
}
