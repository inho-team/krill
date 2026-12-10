import 'dart:async';

import 'package:re_editor/re_editor.dart';

import 'desktop/gutter.dart';
import 'document.dart';
import 'line_diff.dart';
import 'protocol.dart';
import 'unified_diff.dart';

Map<int, GitMark> gitMarks(List<DiffHunk> hunks, {int? lineCount}) => {
  for (final hunk in hunks)
    if (hunk.bLen == 0)
      (lineCount == null || lineCount == 0
              ? hunk.bStart
              : hunk.bStart.clamp(0, lineCount - 1)):
          GitMark.deleted
    else
      for (var i = 0; i < hunk.bLen; i++)
        hunk.bStart + i: hunk.aLen == 0 ? GitMark.added : GitMark.modified,
};

Future<String> gitShow(
  EditorDocument doc,
  String commit, {
  bool missingAsEmpty = false,
}) async {
  try {
    return (await doc.rpc.call('git.show', {
          'path': doc.path,
          'commit': commit,
        }))['text']
        as String;
  } catch (error) {
    if (missingAsEmpty && EditorErrors.code(error) == EditorErrors.notFound) {
      return '';
    }
    rethrow;
  }
}

class GitGutter {
  GitGutter(this.doc, this.model);
  final EditorDocument doc;
  final GutterModel model;
  List<String>? _head;
  List<DiffHunk> hunks = [];
  Timer? _delay;
  CodeLines? _observedCodes;
  CodeLines? _hunkCodes;
  int _revision = 0;
  bool _disposed = false;

  Future<void> start() async {
    try {
      final head = await gitShow(doc, 'HEAD', missingAsEmpty: true);
      if (_disposed) return;
      _head = editorLines(head);
      doc.controller.addListener(_changed);
      await _recompute();
    } catch (_) {
      // A file can open outside a Git repository.
    }
  }

  void _changed() {
    if (doc.controller.isComposing) return;
    final lines = doc.controller.codeLines;
    if (identical(_observedCodes, lines)) return;
    _observedCodes = lines;
    _revision++;
    _delay?.cancel();
    _delay = Timer(
      const Duration(milliseconds: 300),
      () => unawaited(_recompute()),
    );
  }

  Future<void> _recompute() async {
    final head = _head;
    if (head == null) return;
    final revision = ++_revision;
    final codes = _observedCodes = doc.controller.codeLines;
    final right = editorLines(doc.controller.text);
    final changed = await lineDiffAsync(head, right);
    if (_disposed || revision != _revision) return;
    _hunkCodes = codes;
    hunks = changed;
    model.git = gitMarks(changed, lineCount: right.length);
    model.refresh();
  }

  DiffHunk? hunkAt(int line) {
    final last = doc.controller.lineCount - 1;
    return hunks
        .where(
          (hunk) => hunk.bLen == 0
              ? hunk.bStart.clamp(0, last) == line
              : hunk.bStart <= line && line < hunk.bStart + hunk.bLen,
        )
        .firstOrNull;
  }

  List<String> baseLines(DiffHunk hunk) =>
      _head!.sublist(hunk.aStart, hunk.aStart + hunk.aLen);

  bool revert(DiffHunk hunk) {
    if (doc.readOnly ||
        doc.controller.isComposing ||
        !identical(doc.controller.codeLines, _hunkCodes) ||
        !hunks.contains(hunk)) {
      return false;
    }
    final controller = doc.controller;
    final separator = controller.options.lineBreak.value;
    final replacement = editorLines(controller.text)
      ..replaceRange(hunk.bStart, hunk.bStart + hunk.bLen, baseLines(hunk));
    final batch = CodeEditBatch.between(
      controller.codeLines,
      CodeLines.fromText(replacement.join(separator)),
      lineBreak: controller.options.lineBreak,
    );
    if (batch != null) controller.applyLocalEdits(batch.edits);
    return batch != null;
  }

  Future<String?> patchAt(String root, int line) async {
    final base = root.replaceAll('\\', '/').replaceFirst(RegExp(r'/+$'), '');
    final path = doc.path.replaceAll('\\', '/');
    if (!path.startsWith('$base/')) return null;
    final diff =
        (await doc.rpc.call('git.diff', {
              'path': root,
              'file': path.substring(base.length + 1),
              'staged': false,
            }))['text']
            as String;
    final header = unifiedDiffHeader(diff);
    final hunk = parseUnifiedDiff(diff)
        .where(
          (hunk) => hunk.newCount == 0
              ? hunk.newStart.clamp(0, doc.controller.lineCount - 1) == line
              : hunk.newStart - 1 <= line &&
                    line < hunk.newStart - 1 + hunk.newCount,
        )
        .firstOrNull;
    return hunk == null || header.isEmpty
        ? null
        : singleHunkPatch(header, hunk);
  }

  Future<void> stage(String patch) async {
    if (doc.dirty) throw StateError('Save before staging');
    await doc.rpc.call('git.stage_hunk', {
      'key': doc.requestKey().toJson(),
      'path': doc.path,
      'patch': patch,
    });
  }

  void dispose() {
    _disposed = true;
    _delay?.cancel();
    doc.controller.removeListener(_changed);
  }
}
