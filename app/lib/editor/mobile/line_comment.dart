import 'dart:math';

import '../../mobile/fleet.dart';
import '../comments.dart';
import '../unified_diff.dart';
import 'inline_diff.dart';

sealed class CommentAnchor {
  const CommentAnchor();
}

class WorkTreeLines extends CommentAnchor {
  const WorkTreeLines(this.start, this.end);

  final int start, end;
}

class RemovedLines extends CommentAnchor {
  const RemovedLines(this.oldStart, this.oldEnd, this.anchorLine, this.removed);

  final int oldStart, oldEnd, anchorLine;
  final List<String> removed;
}

LineComment commentFor(
  String relPath,
  CommentAnchor anchor,
  String text,
) => switch (anchor) {
  WorkTreeLines(:final start, :final end) => LineComment(
    relPath,
    start,
    end,
    text,
  ),
  RemovedLines(
    :final oldStart,
    :final oldEnd,
    :final anchorLine,
    :final removed,
  ) =>
    LineComment(
      relPath,
      anchorLine,
      anchorLine,
      'Removed lines (old ${oldStart == oldEnd ? oldStart : '$oldStart-$oldEnd'}):\n'
      '${removed.join('\n')}\n\n$text',
    ),
};

class CommentRange {
  const CommentRange({
    required this.selected,
    required this.first,
    required this.last,
    required this.textAt,
    this.removedAnchor,
  });

  final int selected, first, last;
  final String Function(int) textAt;
  final int? removedAnchor;

  CommentAnchor anchor(int start, int end) => removedAnchor == null
      ? WorkTreeLines(start, end)
      : RemovedLines(start, end, removedAnchor!, [
          for (var i = start; i <= end; i++) textAt(i),
        ]);

  bool canExtend(int start, int end, {required bool above}) =>
      end - start + 1 < 50 && (above ? start > first : end < last);
}

CommentRange commentRangeForRows(
  List<DiffRow> rows,
  int index, {
  required int newLineCount,
  required String? Function(int line) newTextAt,
}) {
  final row = rows[index] as CodeRow;
  if (row.newLine case final line?) {
    return CommentRange(
      selected: line,
      first: 1,
      last: max(line, newLineCount),
      textAt: (number) => newTextAt(number) ?? (number == line ? row.text : ''),
    );
  }

  bool removed(int index) =>
      rows[index] is CodeRow &&
      (rows[index] as CodeRow).kind == PatchLineKind.removed;
  var first = index;
  var last = index;
  while (first > 0 && removed(first - 1)) {
    first--;
  }
  while (last + 1 < rows.length && removed(last + 1)) {
    last++;
  }
  final firstOld = (rows[first] as CodeRow).oldLine!;
  final next = rows.elementAtOrNull(last + 1);
  return CommentRange(
    selected: row.oldLine!,
    first: firstOld,
    last: (rows[last] as CodeRow).oldLine!,
    removedAnchor: switch (next) {
      CodeRow(:final newLine?) => newLine,
      FoldRow(:final fromNew) => fromNew,
      _ => max(1, newLineCount),
    },
    textAt: (line) => (rows[first + line - firstOld] as CodeRow).text,
  );
}

List<SessionRef> commentTargets(Fleet fleet, SessionRef origin) => [
  for (final target in fleet.sessions())
    if (target.machineId == origin.machineId &&
        target.space == origin.space &&
        target.term.agent != null)
      target,
];
