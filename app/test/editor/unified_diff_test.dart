import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/gutter.dart';
import 'package:krill_app/editor/git_gutter.dart';
import 'package:krill_app/editor/line_diff.dart';
import 'package:krill_app/editor/unified_diff.dart';

void main() {
  test('marks_added_modified_deleted_at_end', () {
    final marks = gitMarks(const [
      DiffHunk(0, 0, 0, 1),
      DiffHunk(1, 1, 2, 1),
      DiffHunk(5, 1, 5, 0),
    ], lineCount: 5);
    expect(marks, {0: GitMark.added, 2: GitMark.modified, 4: GitMark.deleted});
  });
  test('single_hunk_patch_roundtrip_and_newline_marker', () {
    const diff =
        'diff --git a/a b/a\n--- a/a\n+++ b/a\n'
        '@@ -1,2 +1,2 @@ label\n same\n-old\n+new\n'
        '\\ No newline at end of file\n'
        '@@ -6 +6,2 @@\n keep\n+more\n';
    final hunks = parseUnifiedDiff(diff);
    expect(hunks, hasLength(2));
    expect(hunks.first.oldCount, 2);
    expect(hunks.first.lines.last.noNewlineAfter, isTrue);
    expect(hunks.first.lines.last.kind, PatchLineKind.added);
    final roundtrip = parseUnifiedDiff(
      singleHunkPatch(unifiedDiffHeader(diff), hunks.first),
    );
    expect(roundtrip, hasLength(1));
    expect(roundtrip.single.lines.last.text, 'new');
    expect(roundtrip.single.lines.last.noNewlineAfter, isTrue);
  });
}
