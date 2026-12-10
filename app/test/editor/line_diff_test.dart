import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/diff_layout.dart';
import 'package:krill_app/editor/line_diff.dart';

void main() {
  test('identical_is_empty', () => expect(lineDiff(['a'], ['a']), isEmpty));
  test('pure_insert', () {
    final hunk = lineDiff(['a', 'c'], ['a', 'b', 'c']).single;
    expect((hunk.aStart, hunk.aLen, hunk.bStart, hunk.bLen), (1, 0, 1, 1));
  });
  test('modified_pairs_and_gap_on_shorter_side', () {
    final diff = DiffLayout.fromHunks([const DiffHunk(1, 1, 1, 3)], 3, 5);
    expect(diff.leftGaps, {2: 2});
    expect(diff.leftKinds, {1: RowKind.modified});
    expect(diff.rightKinds, {
      1: RowKind.modified,
      2: RowKind.added,
      3: RowKind.added,
    });
  });
  test('ten_k_with_synthetic_edits_under_200ms', () {
    final original = List.generate(10000, (i) => 'line $i');
    final edited = [
      for (var i = 0; i < original.length; i++) ...[
        if (i % 170 != 0) i % 50 == 0 ? 'changed $i' : original[i],
        if (i % 120 == 0) ...['insert ${i}a', 'insert ${i}b', 'insert ${i}c'],
      ],
    ];
    final took = Stopwatch()..start();
    final hunks = lineDiff(original, edited);
    took.stop();
    expect(took.elapsedMilliseconds, lessThan(200));
    final replay = [...original];
    for (final hunk in hunks.reversed) {
      replay.replaceRange(
        hunk.aStart,
        hunk.aStart + hunk.aLen,
        edited.sublist(hunk.bStart, hunk.bStart + hunk.bLen),
      );
    }
    expect(replay, edited);
  });
}
