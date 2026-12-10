import 'dart:math';

import '../line_diff.dart';
import '../unified_diff.dart';

class DiffMismatch implements Exception {
  const DiffMismatch();
}

sealed class DiffRow {
  const DiffRow();
}

class CodeRow extends DiffRow {
  const CodeRow(this.kind, this.oldLine, this.newLine, this.text);

  final PatchLineKind kind;
  final int? oldLine, newLine;
  final String text;
}

class FoldRow extends DiffRow {
  const FoldRow(this.fromNew, this.toNew, this.hiddenCount);

  final int fromNew, toNew, hiddenCount;
}

List<String> patchTextLines(String text) {
  if (text.isEmpty) return [];
  final lines = text.split('\n');
  if (text.endsWith('\n')) lines.removeLast();
  return lines;
}

int _start(int line, int count) => count == 0 ? line : line - 1;

String reconstructOld(String newText, List<PatchHunk> hunks) {
  if (hunks.isEmpty) return newText;
  final newer = patchTextLines(newText);
  final older = <String>[];
  var cursor = 0;
  var terminated = newText.endsWith('\n');
  for (final hunk in hunks) {
    final newStart = _start(hunk.newStart, hunk.newCount);
    final oldStart = _start(hunk.oldStart, hunk.oldCount);
    if (newStart < cursor ||
        newStart + hunk.newCount > newer.length ||
        oldStart != older.length + newStart - cursor) {
      throw const DiffMismatch();
    }
    older.addAll(newer.getRange(cursor, newStart));
    cursor = newStart;
    for (final line in hunk.lines) {
      if (line.kind != PatchLineKind.removed) {
        if (cursor >= newer.length ||
            newer[cursor] != line.text ||
            line.noNewlineAfter !=
                (cursor == newer.length - 1 && !newText.endsWith('\n'))) {
          throw const DiffMismatch();
        }
        cursor++;
      }
      if (line.kind != PatchLineKind.added) {
        older.add(line.text);
        terminated = !line.noNewlineAfter;
      }
    }
    if (older.length != oldStart + hunk.oldCount ||
        cursor != newStart + hunk.newCount) {
      throw const DiffMismatch();
    }
  }
  if (cursor < newer.length) {
    older.addAll(newer.getRange(cursor, newer.length));
    terminated = newText.endsWith('\n');
  }
  return older.isEmpty ? '' : older.join('\n') + (terminated ? '\n' : '');
}

List<DiffRow> rowsFromPatch(
  List<PatchHunk> hunks, {
  required int newLineCount,
  int context = 3,
}) {
  final rows = <DiffRow>[];
  var nextNew = 1;
  var foldStart = 1;

  void flushFold(int before) {
    if (foldStart < before) {
      rows.add(FoldRow(foldStart, before - 1, before - foldStart));
    }
  }

  for (final hunk in hunks) {
    var oldLine = _start(hunk.oldStart, hunk.oldCount) + 1;
    var newLine = _start(hunk.newStart, hunk.newCount) + 1;
    final visible = <int>{};
    for (var i = 0; i < hunk.lines.length; i++) {
      if (hunk.lines[i].kind == PatchLineKind.context) continue;
      for (
        var j = max(0, i - context);
        j <= min(hunk.lines.length - 1, i + context);
        j++
      ) {
        visible.add(j);
      }
    }
    nextNew = max(nextNew, newLine);
    for (final (i, line) in hunk.lines.indexed) {
      final old = line.kind == PatchLineKind.added ? null : oldLine++;
      final next = line.kind == PatchLineKind.removed ? null : newLine++;
      if (visible.contains(i)) {
        flushFold(nextNew);
        rows.add(CodeRow(line.kind, old, next, line.text));
        foldStart = newLine;
      }
      nextNew = newLine;
    }
  }
  flushFold(max(nextNew, newLineCount + 1));
  return rows;
}

List<DiffRow> rowsFromLineDiff(
  List<DiffHunk> hunks,
  List<String> oldLines,
  List<String> newLines, {
  int context = 3,
}) {
  final patches = <PatchHunk>[];
  var index = 0;
  while (index < hunks.length) {
    final first = hunks[index];
    final lead = min(context, first.bStart);
    final aStart = first.aStart - lead;
    final bStart = first.bStart - lead;
    var oldCursor = aStart;
    var newCursor = bStart;
    final lines = <PatchLine>[];
    void addContext(int end) {
      while (newCursor < end) {
        lines.add(PatchLine(PatchLineKind.context, newLines[newCursor++]));
        oldCursor++;
      }
    }

    do {
      final hunk = hunks[index++];
      addContext(hunk.bStart);
      while (oldCursor < hunk.aStart + hunk.aLen) {
        lines.add(PatchLine(PatchLineKind.removed, oldLines[oldCursor++]));
      }
      while (newCursor < hunk.bStart + hunk.bLen) {
        lines.add(PatchLine(PatchLineKind.added, newLines[newCursor++]));
      }
    } while (index < hunks.length &&
        hunks[index].bStart - newCursor <= context * 2);
    addContext(min(newLines.length, newCursor + context));
    final oldCount = oldCursor - aStart;
    final newCount = newCursor - bStart;
    patches.add(
      PatchHunk(
        aStart + (oldCount == 0 ? 0 : 1),
        oldCount,
        bStart + (newCount == 0 ? 0 : 1),
        newCount,
        lines,
      ),
    );
  }
  return rowsFromPatch(
    patches,
    newLineCount: newLines.length,
    context: context,
  );
}
