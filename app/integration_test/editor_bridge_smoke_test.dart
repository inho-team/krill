import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/src/rust/api/editor.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  setUpAll(initializeBridge);

  for (final (path, text) in [
    ('probe.rs', 'fn main() { let value = 42; }'),
    ('Probe.kt', 'fun main() { val value = 42 }'),
    ('Probe.cs', 'class Probe { int Value = 42; }'),
  ]) {
    testWidgets('native highlighter returns spans for $path', (tester) async {
      final highlighter = (await Highlighter.forPath(path: path, text: text))!;
      try {
        final result = await highlighter.spans(
          seq: BigInt.one,
          firstLine: 0,
          lastLine: 0,
        );
        expect(result.lines.expand((line) => line.spans), isNotEmpty);
      } finally {
        highlighter.release();
      }
    });
  }
}
