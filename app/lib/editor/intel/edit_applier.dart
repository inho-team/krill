import 'package:flutter/foundation.dart';

import '../../model/protocol.dart';
import '../line_diff.dart';
import '../protocol.dart';
import 'intel_bridge.dart' as fx;
import 'intel_document.dart';

typedef EditIssue = ({String path, String reason});
typedef PreviewPresenter = Future<Set<int>?> Function(
  EditPreviewRequest request,
);

sealed class ApplyOutcome {
  const ApplyOutcome();
  const factory ApplyOutcome.applied() = EditApplied;
  const factory ApplyOutcome.cancelled() = EditCancelled;
  const factory ApplyOutcome.conflicts(List<EditIssue> issues) = EditConflicts;
  const factory ApplyOutcome.blocked(List<EditIssue> issues) = EditBlocked;
  const factory ApplyOutcome.invalid(String code) = InvalidEdit;
}

final class EditApplied extends ApplyOutcome {
  const EditApplied();
}

final class EditCancelled extends ApplyOutcome {
  const EditCancelled();
}

final class EditConflicts extends ApplyOutcome {
  const EditConflicts(this.issues);
  final List<EditIssue> issues;
}

final class EditBlocked extends ApplyOutcome {
  const EditBlocked(this.issues);
  final List<EditIssue> issues;
}

final class InvalidEdit extends ApplyOutcome {
  const InvalidEdit(this.code);
  final String code;
}

class EditCancellation extends ChangeNotifier {
  bool _cancelled = false;
  bool get cancelled => _cancelled;
  void cancel() {
    if (_cancelled) return;
    _cancelled = true;
    notifyListeners();
  }
}

class EditPreviewRequest {
  const EditPreviewRequest({
    required this.steps,
    required this.before,
    this.label,
    this.blocked = const [],
    this.skipped = const [],
    this.cancellation,
    this.readBefore,
  });
  final List<fx.EditStep> steps;
  final Map<String, String> before;
  final String? label;
  final List<EditIssue> blocked, skipped;
  final EditCancellation? cancellation;
  final Future<String?> Function(String path)? readBefore;

  bool get cancelled => cancellation?.cancelled ?? false;
}

typedef _Snapshot = ({
  fx.Base base,
  String? text,
  IntelDocument? document,
  int? revision,
  String? problem,
});

class EditApplier {
  const EditApplier({
    required this.call,
    required this.bridge,
    required this.newKey,
    required this.openDoc,
    required this.preview,
    this.currentDocument,
  });
  final JsonRpc call;
  final fx.IntelBridge bridge;
  final EditKey Function() newKey;
  final IntelDocument? Function(String) openDoc;
  final IntelDocument? Function()? currentDocument;
  final PreviewPresenter preview;

  Future<ApplyOutcome> apply(
    String editJson, {
    String? label,
    bool forcePreview = false,
    EditCancellation? cancellation,
    VoidCallback? onApplyStarted,
  }) async {
    try {
      final origin = currentDocument?.call();
      final originRevision = origin?.revision;
      final snapshots = <String, _Snapshot>{};
      var previewBudget = 4 * 1024 * 1024;
      Future<_Snapshot> snapshotFor(String path) async {
        final fetched = await _snapshot(path);
        final text = fetched.text;
        if (text == null) return fetched;
        if (text.length <= previewBudget) {
          previewBudget -= text.length;
          return fetched;
        }
        return (
          base: fetched.base,
          text: null,
          document: fetched.document,
          revision: fetched.revision,
          problem: fetched.problem,
        );
      }

      final requiredPaths = await bridge.workspaceEditNeedsBase(
        editJson: editJson,
      );
      for (final path in requiredPaths) {
        if (cancellation?.cancelled ?? false) {
          return const ApplyOutcome.cancelled();
        }
        snapshots[path] = await snapshotFor(path);
      }
      final steps = await bridge.workspaceEditToSteps(
        editJson: editJson,
        bases: [
          for (final entry in snapshots.entries)
            fx.PathBase(path: entry.key, base: entry.value.base),
        ],
      );
      final before = <String, String>{};
      final blocked = <EditIssue>[];
      final moved = <String, String>{};
      final created = <String>{};
      for (final step in steps) {
        if (cancellation?.cancelled ?? false) {
          return const ApplyOutcome.cancelled();
        }
        switch (step) {
          case fx.EditStep_Text(:final path):
            if (created.contains(path)) {
              before[path] = '';
            } else {
              final source = moved[path] ?? path;
              final snapshot = snapshots[source] ??= await snapshotFor(source);
              if (snapshot.problem case final problem?) {
                blocked.add((path: path, reason: problem));
              }
              if (snapshot.text case final text?) before[path] = text;
            }
          case fx.EditStep_Create(:final path):
            await _guardResource(path, blocked);
            created.add(path);
          case fx.EditStep_Rename(:final from, :final to):
            await _guardResource(from, blocked);
            await _guardResource(to, blocked);
            moved[to] = moved[from] ?? from;
            if (created.remove(from)) created.add(to);
          case fx.EditStep_Delete(:final path):
            await _guardResource(path, blocked);
            created.remove(path);
            moved.remove(path);
        }
      }
      if (origin != null && originRevision != origin.revision) {
        return ApplyOutcome.conflicts([(path: origin.path, reason: 'version')]);
      }
      if (steps.singleOrNull
          case fx.EditStep_Text(
            :final path,
            base: fx.Base_Version(:final field0),
            :final changes,
          )
          when !forcePreview &&
              blocked.isEmpty &&
              origin != null &&
              origin.path == (openDoc(path)?.path ?? path) &&
              origin.editable &&
              origin.version == field0) {
        if (cancellation?.cancelled ?? false) {
          return const ApplyOutcome.cancelled();
        }
        onApplyStarted?.call();
        await origin.applyLocalEdits(changes.map(fx.fromFxChange).toList());
        return const ApplyOutcome.applied();
      }
      return await _confirm(
        EditPreviewRequest(
          steps: steps,
          before: before,
          label: label,
          blocked: blocked,
          cancellation: cancellation,
          readBefore: (path) async {
            final original = moved[path] ?? path;
            final expected = snapshots[original];
            if (expected == null || (cancellation?.cancelled ?? false)) {
              return null;
            }
            final refreshed = await _snapshot(original);
            return refreshed.base == expected.base &&
                    refreshed.revision == expected.revision
                ? refreshed.text
                : null;
          },
        ),
        snapshots,
        onApplyStarted: onApplyStarted,
      );
    } on fx.IntelBridgeError catch (error) {
      return ApplyOutcome.invalid(error.code);
    } on RpcFailure catch (error) {
      return ApplyOutcome.invalid(EditorErrors.code(error));
    } on StateError {
      return const ApplyOutcome.invalid('document_changed');
    }
  }

  Future<ApplyOutcome> applySteps(
    List<fx.EditStep> steps, {
    Map<String, String> before = const {},
    List<EditIssue> skipped = const [],
    String? label,
    EditCancellation? cancellation,
  }) => _confirm(
    EditPreviewRequest(
      steps: steps,
      before: before,
      skipped: skipped,
      label: label,
      cancellation: cancellation,
    ),
    const {},
  );

  Future<_Snapshot> _snapshot(String path) async {
    if (openDoc(path) case final open?) {
      final synchronized = await open.synchronizeEdits();
      return (
        base: fx.Base.version(open.version),
        text: open.text,
        document: open,
        revision: open.revision,
        problem: synchronized ? null : 'version',
      );
    }
    try {
      final result = await call('fs.read', {'path': path});
      final text = result['text'] as String?;
      final large = text != null && result['read_only'] == true;
      return (
        base: fx.Base.hash(result['hash'] as String),
        text: large ? null : text,
        document: null,
        revision: null,
        problem: text == null
            ? EditorErrors.fsBinary
            : (large ? EditorErrors.fsTooLarge : null),
      );
    } on RpcFailure catch (error) {
      return (
        base: const fx.Base.hash(''),
        text: null,
        document: null,
        revision: null,
        problem: EditorErrors.code(error),
      );
    }
  }

  Future<void> _guardResource(String path, List<EditIssue> blocked) async {
    try {
      await call('fs.project_dir', {'path': path});
    } on RpcFailure catch (error) {
      final reason = EditorErrors.code(error);
      if (reason != EditorErrors.notFound) {
        blocked.add((path: path, reason: reason));
      }
    }
  }

  Future<ApplyOutcome> _confirm(
    EditPreviewRequest request,
    Map<String, _Snapshot> snapshots, {
    VoidCallback? onApplyStarted,
  }) async {
    if (request.cancelled ||
        (request.steps.isEmpty &&
            request.blocked.isEmpty &&
            request.skipped.isEmpty)) {
      return const ApplyOutcome.cancelled();
    }
    final selected = await preview(request);
    if (request.cancelled) return const ApplyOutcome.cancelled();
    if (request.blocked.isNotEmpty) {
      return ApplyOutcome.blocked(request.blocked);
    }
    if (selected == null) return const ApplyOutcome.cancelled();
    final steps = [
      for (var i = 0; i < request.steps.length; i++)
        if (request.steps[i] is! fx.EditStep_Text || selected.contains(i))
          request.steps[i],
    ];
    if (steps.isEmpty) return const ApplyOutcome.cancelled();
    final stale = <EditIssue>[
      for (final step in steps.whereType<fx.EditStep_Text>())
        if (snapshots[step.path] case final snapshot?
            when snapshot.document != null &&
                snapshot.document!.revision != snapshot.revision)
          (path: step.path, reason: 'version'),
    ];
    if (stale.isNotEmpty) return ApplyOutcome.conflicts(stale);
    try {
      onApplyStarted?.call();
      final result = await call('edit.apply', {
        'key': newKey().toJson(),
        'steps': steps.map(fx.editStepToJson).toList(),
      });
      if (result['applied'] == true) return const ApplyOutcome.applied();
      return ApplyOutcome.conflicts([
        for (final conflict
            in (result['conflicts'] as List).whereType<JsonObject>())
          (
            path: conflict['path'] as String,
            reason: conflict['reason'] as String,
          ),
      ]);
    } on RpcFailure catch (error) {
      return ApplyOutcome.invalid(EditorErrors.code(error));
    }
  }
}

typedef PreviewLine = ({String text, bool added, bool removed});

List<PreviewLine> previewLines(String before, List<fx.Change> changes) {
  final lines = editorLines(before);
  final result = <PreviewLine>[];
  for (final change in changes.take(200)) {
    final range = change.range;
    final first = (range?.start.line ?? 0).clamp(0, lines.length - 1);
    final last = (range?.end.line ?? lines.length - 1).clamp(
      first,
      lines.length - 1,
    );
    final start = range == null
        ? 0
        : utf16Column(lines[first], range.start.character);
    final end = range == null
        ? lines[last].length
        : utf16Column(lines[last], range.end.character);
    final from = (first - 3).clamp(0, first);
    final to = (last + 4).clamp(last + 1, lines.length);
    final a = lines.sublist(from, to);
    final addedText =
        lines[first].substring(0, start) +
        change.text +
        lines[last].substring(end);
    final b = [
      ...lines.sublist(from, first),
      ...editorLines(addedText),
      ...lines.sublist(last + 1, to),
    ];
    final differences = lineDiff(a, b);
    var offset = 0;
    for (final hunk in differences) {
      for (; offset < hunk.aStart; offset++) {
        result.add((text: a[offset], added: false, removed: false));
      }
      for (final removed in a.skip(hunk.aStart).take(hunk.aLen)) {
        result.add((text: removed, added: false, removed: true));
      }
      for (final added in b.skip(hunk.bStart).take(hunk.bLen)) {
        result.add((text: added, added: true, removed: false));
      }
      offset = hunk.aStart + hunk.aLen;
    }
    for (; offset < a.length; offset++) {
      result.add((text: a[offset], added: false, removed: false));
    }
    if (result.length >= 2000) break;
  }
  return result.take(2000).toList();
}
