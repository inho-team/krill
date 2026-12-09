import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/src/rust/api/terminal.dart';

void main() {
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
