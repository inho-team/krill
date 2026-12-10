import 'dart:async';

import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:material_ui/material_ui.dart';

import '../../../l10n/app_localizations.dart';
import '../../../theme/tokens.dart';
import '../../document.dart' show DocChangeBatch;
import '../../intel/document_request.dart';
import '../../intel/edit_applier.dart';
import '../../intel/intel_bridge.dart' as fx;
import '../../intel/intel_document.dart';
import '../../intel/word_range.dart';
import '../../lsp/capabilities.dart';
import '../../lsp/lsp_client.dart';
import '../../lsp/lsp_status_model.dart';
import '../../protocol.dart';
import 'editor_geometry.dart';
import 'popup_layer.dart';

enum RenameMessage { cannotRename, noEdits }

typedef RenamePrompt = Future<String?> Function(String initial, DocRange range);

class RenameFlow {
  RenameFlow({
    required this.doc,
    required this.bridge,
    required this.applier,
    required this.prompt,
    required this.onMessage,
    required this.onOutcome,
    required LspClient client,
    required CapabilityRegistry caps,
    required LspStatusModel status,
  }) : _request = DocumentLspRequest(doc, client, caps, status);

  final IntelDocument doc;
  final fx.IntelBridge bridge;
  final EditApplier applier;
  final RenamePrompt prompt;
  final ValueChanged<RenameMessage> onMessage;
  final void Function(ApplyOutcome, VoidCallback) onOutcome;
  final DocumentLspRequest _request;
  EditCancellation? _cancellation;
  StreamSubscription<DocChangeBatch>? _changes;
  int _generation = 0;

  Future<void> start() async {
    cancel();
    if (!doc.editable || !_request.supports(LspFeature.rename)) return;
    final generation = _generation;
    final position = doc.caret;
    final path = doc.path;
    final revision = doc.revision;
    final word = wordAt(doc, position);
    var range = word;
    String? initial;
    if (_request.supports(LspFeature.prepareRename)) {
      final result = await _request.run(
        LspFeature.prepareRename,
        'textDocument/prepareRename',
        () => bridge.positionParams(path: path, position: fx.toFxPos(position)),
        (response) => bridge.parsePrepareRename(response: response),
      );
      if (generation != _generation ||
          doc.path != path ||
          doc.revision != revision) {
        return;
      }
      if (result == null) {
        onMessage(RenameMessage.cannotRename);
        return;
      }
      if (result.range case final prepared?) range = fx.fromFxRange(prepared);
      initial = result.placeholder;
    }
    initial ??= _rangeText(range);
    final next = await prompt(initial, range);
    if (next == null ||
        next.trim().isEmpty ||
        next == initial ||
        generation != _generation ||
        doc.path != path ||
        doc.revision != revision) {
      return;
    }
    final anchor = _RenameAnchor(word, position, _rangeText(word), revision);
    _changes = doc.changes.listen(anchor.track);
    await _rename(path, anchor, next, generation);
  }

  String _rangeText(DocRange range) {
    final line = doc.lineText(range.start.line);
    final start = utf16Column(line, range.start.character);
    final end = range.start.line == range.end.line
        ? utf16Column(line, range.end.character).clamp(start, line.length)
        : line.length;
    return line.substring(start, end);
  }

  Future<void> _rename(
    String path,
    _RenameAnchor anchor,
    String name,
    int generation,
  ) async {
    if (generation != _generation || !doc.editable) return;
    final at = anchor.position;
    if (doc.path != path || at == null || !_matches(anchor, at)) {
      await start();
      return;
    }
    final edit = await _request.run(
      LspFeature.rename,
      'textDocument/rename',
      () => bridge.renameParams(
        path: path,
        position: fx.toFxPos(at),
        newName: name,
      ),
      (response) => bridge.parseRename(response: response),
    );
    if (generation != _generation) return;
    if (doc.path != path || edit == null) {
      _stopTracking();
      if (doc.path == path) onMessage(RenameMessage.noEdits);
      return;
    }
    final cancellation = _cancellation = EditCancellation();
    try {
      final outcome = await applier.apply(edit, cancellation: cancellation);
      if (generation == _generation) {
        if (outcome is! EditConflicts) _stopTracking();
        onOutcome(
          outcome,
          () => unawaited(_rename(path, anchor, name, generation)),
        );
      }
    } finally {
      if (_cancellation == cancellation) _cancellation = null;
      cancellation.dispose();
    }
  }

  bool _matches(_RenameAnchor anchor, Pos at) {
    if (anchor.revision != doc.revision) return false;
    final actual = wordAt(doc, at);
    return comparePositions(actual.start, anchor.range.start) == 0 &&
        comparePositions(actual.end, anchor.range.end) == 0 &&
        _rangeText(actual) == anchor.identifier;
  }

  void _stopTracking() {
    unawaited(_changes?.cancel());
    _changes = null;
  }

  void cancel() {
    _generation++;
    _request.cancel();
    _cancellation?.cancel();
    _stopTracking();
  }
}

class _RenameAnchor {
  _RenameAnchor(this.range, this.position, this.identifier, this.revision);

  DocRange range;
  Pos? position;
  final String identifier;
  int revision;

  void track(DocChangeBatch batch) {
    revision++;
    for (final change in batch.changes) {
      final edit = change.range;
      final at = position;
      if (edit == null || at == null) {
        position = null;
        return;
      }
      if (comparePositions(edit.end, range.start) <= 0) {
        final end = afterText(edit.start, change.text);
        Pos move(Pos old) => old.line == edit.end.line
            ? Pos(end.line, end.character + old.character - edit.end.character)
            : Pos(old.line + end.line - edit.end.line, old.character);
        range = DocRange(move(range.start), move(range.end));
        position = move(at);
      } else if (comparePositions(edit.start, range.end) < 0) {
        position = null;
        return;
      }
    }
  }
}

class RenamePopup {
  RenamePopup({
    required this.popups,
    required this.geometry,
    required this.focus,
  });
  final PopupLayer popups;
  final EditorGeometry geometry;
  final FocusNode focus;
  Completer<String?>? _answer;

  Future<String?> open(String initial, DocRange range) async {
    cancel();
    final anchor = geometry.rangeRect(range) ?? geometry.caretRect();
    if (anchor == null) return null;
    final answer = _answer = Completer<String?>();
    popups.show(
      'rename',
      anchor,
      SizedBox(
        width: (anchor.width + 120).clamp(200, 480),
        child: _RenameInput(initial: initial, onFinish: _finish),
      ),
    );
    final result = await answer.future;
    if (_answer == answer) {
      _answer = null;
      popups.hide('rename');
      if (focus.context != null) focus.requestFocus();
    }
    return result;
  }

  void _finish(String? text) {
    final answer = _answer;
    if (answer != null && !answer.isCompleted) answer.complete(text);
  }

  void cancel() {
    _finish(null);
    _answer = null;
    popups.hide('rename');
  }
}

class _RenameInput extends StatefulWidget {
  const _RenameInput({required this.initial, required this.onFinish});
  final String initial;
  final ValueChanged<String?> onFinish;

  @override
  State<_RenameInput> createState() => _RenameInputState();
}

class _RenameInputState extends State<_RenameInput> {
  late final _text = TextEditingController.fromValue(
    TextEditingValue(
      text: widget.initial,
      selection: TextSelection(
        baseOffset: 0,
        extentOffset: widget.initial.length,
      ),
    ),
  );

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final valid = _text.text.trim().isNotEmpty && _text.text != widget.initial;
    return CallbackShortcuts(
      bindings: {
        const SingleActivator(LogicalKeyboardKey.escape): () =>
            widget.onFinish(null),
      },
      child: Padding(
        padding: const EdgeInsets.all(KrillSpace.rowX),
        child: Row(
          children: [
            Expanded(
              child: TextField(
                controller: _text,
                autofocus: true,
                decoration: InputDecoration(labelText: l10n.editor_rename_name),
                onChanged: (_) => setState(() {}),
                onSubmitted: (_) {
                  if (valid) widget.onFinish(_text.text);
                },
              ),
            ),
            IconButton(
              tooltip: l10n.editor_edit_apply,
              icon: const Icon(Icons.check),
              onPressed: valid ? () => widget.onFinish(_text.text) : null,
            ),
          ],
        ),
      ),
    );
  }

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }
}
