import 'dart:ui';

/// Kind of a row in an aligned side-by-side diff.
enum RowKind { same, removed, added, modified, filler }

/// Two documents aligned row by row, with filler rows where one side has no
/// counterpart, so pixel-synchronised scrolling keeps rows side by side.
class AlignedDiff {
  AlignedDiff(this.left, this.right, this.leftKinds, this.rightKinds,
      this.leftNumbers, this.rightNumbers);

  final List<String> left;
  final List<String> right;
  final List<RowKind> leftKinds;
  final List<RowKind> rightKinds;

  /// Original 1-based line number per row, or null for filler rows.
  final List<int?> leftNumbers;
  final List<int?> rightNumbers;

  /// Builds a deterministic "agent edit" of [source]: every 50th line is
  /// modified, a 3-line block is added after every 120th line and every 170th
  /// line is removed.
  factory AlignedDiff.synthetic(String source) {
    final lines = source.split('\n');
    final left = <String>[], right = <String>[];
    final lk = <RowKind>[], rk = <RowKind>[];
    final ln = <int?>[], rn = <int?>[];
    var rightLine = 0;
    for (var i = 0; i < lines.length; i++) {
      final text = lines[i];
      if (i > 0 && i % 170 == 0) {
        left.add(text);
        lk.add(RowKind.removed);
        ln.add(i + 1);
        right.add('');
        rk.add(RowKind.filler);
        rn.add(null);
        continue;
      }
      rightLine++;
      if (i > 0 && i % 50 == 0) {
        left.add(text);
        lk.add(RowKind.modified);
        right.add('$text // agent: tightened bound');
        rk.add(RowKind.modified);
      } else {
        left.add(text);
        lk.add(RowKind.same);
        right.add(text);
        rk.add(RowKind.same);
      }
      ln.add(i + 1);
      rn.add(rightLine);
      if (i > 0 && i % 120 == 0) {
        for (var k = 0; k < 3; k++) {
          left.add('');
          lk.add(RowKind.filler);
          ln.add(null);
          rightLine++;
          right.add('        tracing::debug!("agent added line $k");');
          rk.add(RowKind.added);
          rn.add(rightLine);
        }
      }
    }
    return AlignedDiff(left, right, lk, rk, ln, rn);
  }

  static Color? colorFor(RowKind kind) => switch (kind) {
        RowKind.same => null,
        RowKind.removed => const Color(0x40f85149),
        RowKind.added => const Color(0x402ea043),
        RowKind.modified => const Color(0x301f6feb),
        RowKind.filler => const Color(0x18ffffff),
      };
}
