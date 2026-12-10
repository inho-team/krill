import 'dart:convert';
import 'dart:io';

import 'package:flutter_rust_bridge/flutter_rust_bridge_for_generated.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart';
import 'package:krill_app/src/rust/frb_generated.dart';

void main() {
  final dylib = Platform.environment['KRILL_BRIDGE_DYLIB'];
  test('real_bridge_completion_params_round_trip', () async {
    await RustLib.init(externalLibrary: ExternalLibrary.open(dylib!));
    try {
      final json = jsonDecode(
        const RustIntelBridge().completionParams(
          path: '/r/a b.rs',
          position: const Position(line: 3, character: 4),
          trigger: '.',
        ),
      ) as Map;
      expect(json['context'], {'triggerKind': 2, 'triggerCharacter': '.'});
      expect(json['textDocument'], {'uri': 'file:///r/a%20b.rs'});
    } finally {
      RustLib.dispose();
    }
  }, skip: !Platform.isMacOS || dylib == null || !File(dylib).existsSync());
}
