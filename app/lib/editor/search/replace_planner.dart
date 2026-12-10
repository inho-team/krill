import '../intel/edit_applier.dart';
import '../intel/intel_bridge.dart' as fx;
import '../intel/intel_document.dart';
import '../line_diff.dart';
import '../protocol.dart';
import 'search_model.dart';

class ReplacePlan {
  const ReplacePlan({
    required this.steps,
    required this.skipped,
    this.before = const {},
    this.invalid = false,
  });
  const ReplacePlan.invalid()
    : this(steps: const [], skipped: const [], invalid: true);
  final List<fx.EditStep> steps;
  final List<EditIssue> skipped;
  final Map<String, String> before;
  final bool invalid;
}

Future<ReplacePlan> planReplace({
  required SearchQuery q,
  required String replacement,
  required Map<String, List<SearchHit>> hits,
  required fx.IntelBridge bridge,
  required Future<({String text, String hash})> Function(String path) read,
  required IntelDocument? Function(String path) openDoc,
  bool Function()? isCancelled,
}) async {
  final steps = <fx.EditStep>[];
  final skipped = <EditIssue>[];
  final before = <String, String>{};
  var previewBudget = 4 * 1024 * 1024;
  for (final MapEntry(key: path, value: fileHits) in hits.entries) {
    if (isCancelled?.call() == true) break;
    try {
      final open = openDoc(path);
      final String text;
      final fx.Base base;
      if (open != null) {
        if (!await open.synchronizeEdits()) {
          throw const _CannotReplace('changed_since_search');
        }
        text = open.text;
        base = fx.Base.version(open.version);
      } else {
        final snapshot = await read(path);
        text = snapshot.text;
        base = fx.Base.hash(snapshot.hash);
      }
      final changes = _changes(
        editorLines(text),
        fileHits,
        q,
        replacement,
        bridge,
      );
      if (changes.isEmpty) continue;
      steps.add(
        fx.EditStep.text(
          path: path,
          base: base,
          changes: changes.map(fx.toFxChange).toList(),
        ),
      );
      if (text.length <= previewBudget) {
        before[path] = text;
        previewBudget -= text.length;
      }
    } on _CannotReplace catch (error) {
      skipped.add((path: path, reason: error.reason));
    } on fx.IntelBridgeError catch (error) {
      if (error.code == 'invalid_pattern') return const ReplacePlan.invalid();
      skipped.add((path: path, reason: 'cannot_replace'));
    } catch (error) {
      final code = EditorErrors.code(error);
      skipped.add((
        path: path,
        reason: code == EditorErrors.notFound ? 'changed_since_search' : code,
      ));
    }
  }
  return ReplacePlan(steps: steps, skipped: skipped, before: before);
}

class _CannotReplace implements Exception {
  const _CannotReplace(this.reason);
  final String reason;
}

List<Change> _changes(
  List<String> lines,
  List<SearchHit> hits,
  SearchQuery q,
  String replacement,
  fx.IntelBridge bridge,
) {
  final ordered = hits.toList()
    ..sort((a, b) {
      final line = b.line.compareTo(a.line);
      return line == 0 ? b.character.compareTo(a.character) : line;
    });
  final result = <Change>[];
  SearchHit? previous;
  for (final hit in ordered) {
    final line = lines.elementAtOrNull(hit.line);
    if (line == null ||
        hit.character > hit.endCharacter ||
        utf16Column(line, hit.character) != hit.character ||
        utf16Column(line, hit.endCharacter) != hit.endCharacter ||
        !line.contains(hit.preview)) {
      throw const _CannotReplace('changed_since_search');
    }
    final matched = line.substring(hit.character, hit.endCharacter);
    if (!q.regex &&
        (q.caseSensitive
            ? matched != q.text
            : matched.toLowerCase() != q.text.toLowerCase())) {
      throw const _CannotReplace('changed_since_search');
    }
    if (previous != null &&
        previous.line == hit.line &&
        hit.endCharacter > previous.character) {
      throw const _CannotReplace('cannot_replace');
    }
    final text = q.regex
        ? bridge.expandReplacement(
            pattern: q.text,
            caseSensitive: q.caseSensitive,
            matched: matched,
            replacement: replacement,
          )
        : replacement;
    result.add(
      Change(
        range: DocRange(
          Pos(hit.line, hit.character),
          Pos(hit.line, hit.endCharacter),
        ),
        text: text,
      ),
    );
    previous = hit;
  }
  return result;
}
