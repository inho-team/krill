import 'dart:isolate';
import 'dart:math';
import 'dart:typed_data';

class DiffHunk {
  const DiffHunk(this.aStart, this.aLen, this.bStart, this.bLen);
  final int aStart, aLen, bStart, bLen;
}

List<String> editorLines(String text) => text.split(RegExp(r'\r\n|\n|\r'));

Future<List<DiffHunk>> lineDiffAsync(List<String> a, List<String> b) async =>
    a.length + b.length > 4000
    ? Isolate.run(() => lineDiff(a, b))
    : lineDiff(a, b);

List<DiffHunk> lineDiff(List<String> a, List<String> b) {
  var start = 0;
  while (start < min(a.length, b.length) && a[start] == b[start]) {
    start++;
  }
  var aEnd = a.length;
  var bEnd = b.length;
  while (aEnd > start && bEnd > start && a[aEnd - 1] == b[bEnd - 1]) {
    aEnd--;
    bEnd--;
  }
  final n = aEnd - start;
  final m = bEnd - start;
  if (n == 0 || m == 0) return n == m ? [] : [DiffHunk(start, n, start, m)];

  // Cap the trace for unrelated files. One replacement still describes the
  // entire changed range if a shortest edit script exceeds the trace budget.
  final limit = min(n + m, 2048);
  if ((n - m).abs() > limit) return [DiffHunk(start, n, start, m)];
  final frontier = Int32List(2 * limit + 3);
  final center = limit + 1;
  final trace = <Int32List>[];
  for (var d = 0; d <= limit; d++) {
    final step = Int32List(d + 1);
    trace.add(step);
    for (var k = -d; k <= d; k += 2) {
      final index = center + k;
      final down =
          k == -d || (k != d && frontier[index - 1] < frontier[index + 1]);
      var x = down ? frontier[index + 1] : frontier[index - 1] + 1;
      var y = x - k;
      while (x < n && y < m && a[start + x] == b[start + y]) {
        x++;
        y++;
      }
      frontier[index] = step[(k + d) ~/ 2] = x;
      if (x >= n && y >= m) return _backtrack(trace, n, m, start);
    }
  }
  return [DiffHunk(start, n, start, m)];
}

enum _Move { equal, insert, remove }

List<DiffHunk> _backtrack(List<Int32List> trace, int x, int y, int start) {
  final reversed = <_Move>[];
  for (var d = trace.length - 1; d > 0; d--) {
    final k = x - y;
    final previous = trace[d - 1];
    int xAt(int diagonal) => previous[(diagonal + d - 1) ~/ 2];
    final down = k == -d || (k != d && xAt(k - 1) < xAt(k + 1));
    final previousK = down ? k + 1 : k - 1;
    final previousX = xAt(previousK);
    final previousY = previousX - previousK;
    while (x > previousX && y > previousY) {
      reversed.add(_Move.equal);
      x--;
      y--;
    }
    reversed.add(down ? _Move.insert : _Move.remove);
    x = previousX;
    y = previousY;
  }
  reversed.addAll(List.filled(x, _Move.equal));
  final hunks = <DiffHunk>[];
  x = y = start;
  int? aStart, bStart;
  for (final move in reversed.reversed) {
    if (move == _Move.equal) {
      if (aStart != null) {
        hunks.add(DiffHunk(aStart, x - aStart, bStart!, y - bStart));
        aStart = bStart = null;
      }
      x++;
      y++;
    } else {
      aStart ??= x;
      bStart ??= y;
      if (move == _Move.remove) x++;
      if (move == _Move.insert) y++;
    }
  }
  if (aStart != null) {
    hunks.add(DiffHunk(aStart, x - aStart, bStart!, y - bStart));
  }
  return hunks;
}
