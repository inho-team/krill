import 'dart:io';

import 'package:flutter_rust_bridge/flutter_rust_bridge_for_generated.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/syntax.dart';
import 'package:krill_app/src/rust/frb_generated.dart';

void main() {
  final dylib = Platform.environment['KRILL_BRIDGE_DYLIB'];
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
  }, skip: !Platform.isMacOS || dylib == null || !File(dylib).existsSync());
}
