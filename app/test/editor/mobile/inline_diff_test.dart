import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/line_diff.dart';
import 'package:krill_app/editor/mobile/inline_diff.dart';
import 'package:krill_app/editor/unified_diff.dart';

void main() {
  test('reconstruct_old_roundtrip', () {
    const newer = '위\r\n새😀\r\n아래\r\n';
    final patch = parseUnifiedDiff(
      '@@ -1,3 +1,3 @@\n 위\r\n-옛😀\r\n+새😀\r\n 아래\r\n',
    );
    expect(reconstructOld(newer, patch), '위\r\n옛😀\r\n아래\r\n');
  });

  test('reconstruct_old_keeps_missing_final_newline', () {
    final patch = parseUnifiedDiff(
      '@@ -1 +1 @@\n-옛\n\\ No newline at end of file\n+새\n',
    );
    expect(reconstructOld('새\n', patch), '옛');
  });

  test('reconstruct_mismatch_throws', () {
    final patch = parseUnifiedDiff('@@ -1 +1 @@\n-before\n+after\n');
    expect(
      () => reconstructOld('changed again\n', patch),
      throwsA(isA<DiffMismatch>()),
    );
  });

  const patch =
      '@@ -47,7 +47,7 @@\n line 47\n line 48\n line 49\n-line 50\n+changed\n line 51\n line 52\n line 53\n';

  test('rows_fold_long_context', () {
    final rows = rowsFromPatch(parseUnifiedDiff(patch), newLineCount: 100);
    expect(rows.length, 10);
    expect((rows.first as FoldRow).hiddenCount, 46);
    expect((rows.last as FoldRow).hiddenCount, 47);
    expect(rows.whereType<CodeRow>().map((row) => row.kind), [
      PatchLineKind.context,
      PatchLineKind.context,
      PatchLineKind.context,
      PatchLineKind.removed,
      PatchLineKind.added,
      PatchLineKind.context,
      PatchLineKind.context,
      PatchLineKind.context,
    ]);
  });

  test('rows_from_line_diff_match_rows_from_patch', () {
    final previous = List.generate(100, (i) => 'line ${i + 1}');
    final next = [...previous]..[49] = 'changed';
    Object rowKey(DiffRow row) => switch (row) {
      CodeRow(:final kind, :final oldLine, :final newLine, :final text) => (
        kind,
        oldLine,
        newLine,
        text,
      ),
      FoldRow(:final fromNew, :final toNew, :final hiddenCount) => (
        fromNew,
        toNew,
        hiddenCount,
      ),
    };
    expect(
      rowsFromLineDiff(lineDiff(previous, next), previous, next).map(rowKey),
      rowsFromPatch(parseUnifiedDiff(patch), newLineCount: 100).map(rowKey),
    );
  });
}
