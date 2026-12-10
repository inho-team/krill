enum PatchLineKind { context, added, removed }

class PatchLine {
  const PatchLine(this.kind, this.text, {this.noNewlineAfter = false});
  final PatchLineKind kind;
  final String text;
  final bool noNewlineAfter;
}

class PatchHunk {
  const PatchHunk(
    this.oldStart,
    this.oldCount,
    this.newStart,
    this.newCount,
    this.lines,
  );
  final int oldStart, oldCount, newStart, newCount;
  final List<PatchLine> lines;
}

final _hunkHeader = RegExp(r'^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@');
const _noNewline = r'\ No newline at end of file';

String unifiedDiffHeader(String unifiedDiff) {
  final lines = unifiedDiff.split('\n');
  final start = lines.indexWhere((line) => line.startsWith('diff --git '));
  if (start < 0) return '';
  final end = lines.indexWhere((line) => line.startsWith('+++ '), start);
  return end < 0 ? '' : '${lines.sublist(start, end + 1).join('\n')}\n';
}

List<PatchHunk> parseUnifiedDiff(String unifiedDiff) {
  final result = <PatchHunk>[];
  PatchHunk? active;
  var lines = <PatchLine>[];
  var removed = 0;
  var added = 0;
  for (final line in unifiedDiff.split('\n')) {
    final match = _hunkHeader.firstMatch(line);
    if (match != null) {
      lines = [];
      active = PatchHunk(
        int.parse(match[1]!),
        int.parse(match[2] ?? '1'),
        int.parse(match[3]!),
        int.parse(match[4] ?? '1'),
        lines,
      );
      result.add(active);
      removed = added = 0;
      continue;
    }
    if (active == null) continue;
    if (line.startsWith(_noNewline) && lines.isNotEmpty) {
      final before = lines.last;
      lines[lines.length - 1] = PatchLine(
        before.kind,
        before.text,
        noNewlineAfter: true,
      );
      continue;
    }
    if (line.isEmpty ||
        (removed >= active.oldCount && added >= active.newCount)) {
      continue;
    }
    final kind = switch (line[0]) {
      ' ' => PatchLineKind.context,
      '-' => PatchLineKind.removed,
      '+' => PatchLineKind.added,
      _ => null,
    };
    if (kind == null) continue;
    if (kind != PatchLineKind.added) removed++;
    if (kind != PatchLineKind.removed) added++;
    lines.add(PatchLine(kind, line.substring(1)));
  }
  return result;
}

String singleHunkPatch(String header, PatchHunk hunk) {
  final out = StringBuffer(header);
  if (header.isNotEmpty && !header.endsWith('\n')) out.writeln();
  out.writeln(
    '@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount} @@',
  );
  for (final line in hunk.lines) {
    final prefix = switch (line.kind) {
      PatchLineKind.context => ' ',
      PatchLineKind.added => '+',
      PatchLineKind.removed => '-',
    };
    out.writeln('$prefix${line.text}');
    if (line.noNewlineAfter) out.writeln(_noNewline);
  }
  return out.toString();
}
