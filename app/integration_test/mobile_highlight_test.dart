import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/editor/syntax.dart';
import 'package:krill_app/main.dart';

import 'mobile_highlight_fixture.dart';

double _p95(List<int> values) {
  values.sort();
  return values[(values.length * .95).ceil() - 1] / 1000;
}

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(initializeBridge);

  testWidgets('measures mobile highlighting on the 10k gate fixture', (
    _,
  ) async {
    final fixture = mobileFixture();
    final watch = Stopwatch()..start();
    final highlighter = (await rustSyntaxHighlighter(
      '/mobile/fixture.rs',
      fixture,
    ))!;
    try {
      final creation = watch.elapsedMicroseconds / 1000;
      final spans = <int>[];
      final edits = <int>[];
      var seq = 0;
      for (var run = 0; run < 25; run++) {
        final first = 4000 + 60 * run;
        watch.reset();
        final sample = await highlighter.spans(++seq, first, first + 59);
        spans.add(watch.elapsedMicroseconds);
        expect(sample.lines.expand((line) => line.spans), isNotEmpty);

        watch.reset();
        highlighter.edit([
          Change(
            range: const DocRange(Pos(4000, 0), Pos(4000, 1)),
            text: run.isEven ? ' ' : '/',
          ),
        ], run + 1);
        await highlighter.spans(++seq, first, first + 59);
        edits.add(watch.elapsedMicroseconds);
      }
      // ignore: avoid_print
      print(
        jsonEncode({
          'create_ms': creation,
          'spans_p95_ms': _p95(spans),
          'edit_spans_p95_ms': _p95(edits),
        }),
      );
    } finally {
      highlighter.dispose();
    }
  });
}
