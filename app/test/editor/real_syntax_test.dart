import 'dart:io';

import 'package:flutter_rust_bridge/flutter_rust_bridge_for_generated.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/editor/syntax.dart';
import 'package:krill_app/src/rust/frb_generated.dart';

void main() {
  final dylib = Platform.environment['KRILL_BRIDGE_DYLIB'];
  final missingBridge =
      !Platform.isMacOS || dylib == null || !File(dylib).existsSync();

  test('100 clustered native edits match fresh UTF-16 syntax spans', () async {
    await RustLib.init(externalLibrary: ExternalLibrary.open(dylib!));
    addTearDown(RustLib.dispose);
    final lines = [
      'fn demo() {',
      for (var i = 1; i < 9999; i++) '    let 수$i = "😀";',
      '}',
    ];
    final syntax = (await rustSyntaxHighlighter(
      'fixture.rs',
      lines.join('\n'),
    ))!;
    addTearDown(syntax.dispose);
    await syntax.spans(1, 5000, 5099);

    final inserted = [
      for (var line = 5099; line >= 5000; line--)
        Change(range: DocRange(Pos(line, 4), Pos(line, 4)), text: '// '),
    ];
    final deleted = [
      for (var line = 5099; line >= 5000; line--)
        Change(range: DocRange(Pos(line, 4), Pos(line, 7)), text: ''),
    ];
    final insertTimes = <int>[];
    final deleteTimes = <int>[];
    var version = 0;
    for (var i = 0; i < 81; i++) {
      final watch = Stopwatch()..start();
      syntax.edit(inserted, ++version);
      watch.stop();
      if (i >= 20) insertTimes.add(watch.elapsedMicroseconds);
      watch
        ..reset()
        ..start();
      syntax.edit(deleted, ++version);
      watch.stop();
      if (i >= 20) deleteTimes.add(watch.elapsedMicroseconds);
    }
    insertTimes.sort();
    deleteTimes.sort();
    // ignore: avoid_print
    print(
      '100 native edit medians: insert ${insertTimes[30]} µs, delete ${deleteTimes[30]} µs',
    );

    // The timing loop can exhaust the edit queue. Render its result so the
    // final comparison exercises an incremental parse of the next batch.
    await syntax.spans(2, 4999, 5100);
    syntax.edit(inserted, ++version);
    for (var line = 5000; line <= 5099; line++) {
      lines[line] = lines[line].replaceRange(4, 4, '// ');
    }
    final fresh = (await rustSyntaxHighlighter(
      'fixture.rs',
      lines.join('\n'),
    ))!;
    addTearDown(fresh.dispose);
    final incremental = await syntax.spans(3, 4999, 5100);
    final reparsed = await fresh.spans(1, 4999, 5100);
    expect(incremental.version, version);
    expect(_spans(incremental), _spans(reparsed));
    expect(incremental.lines[1].spans.single.kind, 'comment');
  }, skip: missingBridge);

  test('real_highlighter_colors_rust_fn', () async {
    await RustLib.init(externalLibrary: ExternalLibrary.open(dylib!));
    try {
      const path = '../crates/krill-daemon/tests/rpc.rs';
      final file = File(path).readAsStringSync();
      final lines = file.split('\n');
      final line = lines.indexWhere((text) => text.startsWith('fn '));
      expect(line, greaterThanOrEqualTo(0));
      final syntax = (await rustSyntaxHighlighter(path, file))!;
      try {
        final result = await syntax.spans(1, line, line);
        expect(
          result.lines.single.spans.any(
            (span) =>
                span.start == 0 && span.end == 2 && span.kind == 'keyword',
          ),
          isTrue,
        );
      } finally {
        syntax.dispose();
      }
    } finally {
      RustLib.dispose();
    }
  }, skip: missingBridge);
}

List<List<Object>> _spans(SpansResult result) => [
  for (final line in result.lines)
    [
      line.line,
      [for (final span in line.spans) (span.start, span.end, span.kind)],
    ],
];
