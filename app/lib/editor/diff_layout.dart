import 'dart:math';

import 'line_diff.dart';

enum RowKind { removed, added, modified }

class DiffLayout {
  DiffLayout._(this.hunks);

  final List<DiffHunk> hunks;
  final leftGaps = <int, int>{};
  final rightGaps = <int, int>{};
  final leftKinds = <int, RowKind>{};
  final rightKinds = <int, RowKind>{};

  static DiffLayout fromHunks(
    List<DiffHunk> hunks,
    int leftLines,
    int rightLines,
  ) {
    final layout = DiffLayout._(hunks);
    for (final hunk in hunks) {
      final pairs = min(hunk.aLen, hunk.bLen);
      for (var i = 0; i < hunk.aLen; i++) {
        layout.leftKinds[hunk.aStart + i] = i < pairs
            ? RowKind.modified
            : RowKind.removed;
      }
      for (var i = 0; i < hunk.bLen; i++) {
        layout.rightKinds[hunk.bStart + i] = i < pairs
            ? RowKind.modified
            : RowKind.added;
      }
      final extra = hunk.bLen - hunk.aLen;
      if (extra > 0) {
        layout.leftGaps.update(
          (hunk.aStart + hunk.aLen).clamp(0, leftLines),
          (old) => old + extra,
          ifAbsent: () => extra,
        );
      } else if (extra < 0) {
        layout.rightGaps.update(
          (hunk.bStart + hunk.bLen).clamp(0, rightLines),
          (old) => old - extra,
          ifAbsent: () => -extra,
        );
      }
    }
    return layout;
  }
}

class InlineLayout {
  InlineLayout._();
  final removedBefore = <int, List<String>>{};
  final kinds = <int, RowKind>{};

  static InlineLayout fromHunks(List<DiffHunk> hunks, List<String> left) {
    final layout = InlineLayout._();
    for (final hunk in hunks) {
      if (hunk.aLen > 0) {
        layout.removedBefore
            .putIfAbsent(hunk.bStart, () => [])
            .addAll(left.getRange(hunk.aStart, hunk.aStart + hunk.aLen));
      }
      for (var i = 0; i < hunk.bLen; i++) {
        layout.kinds[hunk.bStart + i] = i < hunk.aLen
            ? RowKind.modified
            : RowKind.added;
      }
    }
    return layout;
  }
}
