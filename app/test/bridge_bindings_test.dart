import 'dart:io';

import 'package:flutter_rust_bridge/flutter_rust_bridge_for_generated.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/bridge/highlighter.dart';
import 'package:krill_app/src/rust/api/editor.dart';
import 'package:krill_app/src/rust/api/terminal.dart';
import 'package:krill_app/src/rust/frb_generated.dart';

void main() {
  final dylib = Platform.environment['KRILL_BRIDGE_DYLIB'];
  test('highlighter_disposal_releases_the_rust_opaque', () async {
    await RustLib.init(externalLibrary: ExternalLibrary.open(dylib!));
    addTearDown(RustLib.dispose);
    final highlighter = await Highlighter.newInstance(
      lang: 'rust',
      text: 'fn main() {}',
    );
    expect(highlighter.isDisposed, isFalse);
    highlighter.close();
    expect(highlighter.isDisposed, isTrue);
    highlighter.close();
  }, skip: dylib == null);

  test('attach_metadata_retains_unsigned_stream_positions', () {
    final position = (BigInt.one << 63) + BigInt.one;
    final metadata = AttachInfo(
      replayBytes: BigInt.from(5),
      liveStart: position,
      lost: true,
    );

    expect(metadata.replayBytes, BigInt.from(5));
    expect(metadata.liveStart, position);
    expect(metadata.lost, isTrue);
  });
}
