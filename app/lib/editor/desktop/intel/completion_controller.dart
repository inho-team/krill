import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../../desktop/fuzzy.dart';
import '../../intel/document_request.dart';
import '../../intel/intel_bridge.dart' as fx;
import '../../intel/intel_document.dart';
import '../../intel/snippet.dart';
import '../../intel/word_range.dart';
import '../../lsp/capabilities.dart';
import '../../lsp/lsp_client.dart';
import '../../lsp/lsp_status_model.dart';
import '../../protocol.dart';

const completionDebounce = Duration(milliseconds: 120);
const completionResolveDelay = Duration(milliseconds: 80);
const completionMaxItems = 200;
const completionVisibleRows = 10;

class CompletionState {
  const CompletionState(this.items, this.selected, this.wordRange, this.query);
  final List<fx.CompletionItem> items;
  final int selected;
  final DocRange wordRange;
  final String query;
  fx.CompletionItem get item => items[selected];
  String? get documentation => item.documentation;
}

class CompletionController {
  CompletionController({
    required LspClient client,
    required this.bridge,
    required this.caps,
    required LspStatusModel status,
    required this.doc,
  }) : _request = DocumentLspRequest(doc, client, caps, status),
       _resolver = DocumentLspRequest(doc, client, caps, status);

  final fx.IntelBridge bridge;
  final CapabilityRegistry caps;
  final IntelDocument doc;
  final DocumentLspRequest _request, _resolver;
  final _state = ValueNotifier<CompletionState?>(null);
  ValueListenable<CompletionState?> get state => _state;

  fx.CompletionList? _source;
  Timer? _typing, _resolving;
  bool _disposed = false;
  bool _accepting = false;
  String? _path;
  int? _revision;

  void onUserInput(String inserted) {
    if (_accepting || _disposed) return;
    final lang = doc.lang;
    if (!doc.editable ||
        lang == null ||
        !_request.supports(LspFeature.completion)) {
      dismiss();
      return;
    }
    if (caps.of(lang)?.completionTriggers.contains(inserted) ?? false) {
      _start(trigger: inserted);
      return;
    }
    if (inserted.runes.length != 1 || !isIdentifier(inserted)) {
      dismiss();
      return;
    }
    final word = wordAt(doc, doc.caret);
    final old = _state.value;
    final source = _source;
    if (old != null &&
        source != null &&
        !source.incomplete &&
        _path == doc.path &&
        comparePositions(word.start, old.wordRange.start) == 0) {
      _present(source, word);
      return;
    }
    _typing?.cancel();
    _request.cancel();
    _resolver.cancel();
    _typing = Timer(completionDebounce, _start);
  }

  void triggerManually() => _start();

  void _start({String? trigger}) {
    _typing?.cancel();
    _typing = null;
    _resolving?.cancel();
    _resolver.cancel();
    _request.cancel();
    _source = null;
    _state.value = null;
    if (!doc.editable || _disposed) return;
    unawaited(_complete(trigger));
  }

  Future<void> _complete(String? trigger) async {
    final at = doc.caret;
    final word = wordAt(doc, at);
    final result = await _request.run(
      LspFeature.completion,
      'textDocument/completion',
      () => bridge.completionParams(
        path: doc.path,
        position: fx.toFxPos(at),
        trigger: trigger,
      ),
      (response) => bridge.parseCompletion(response: response),
    );
    if (result == null || _disposed || !containsPosition(word, doc.caret)) {
      return;
    }
    _present(result, word);
  }

  void _present(fx.CompletionList source, DocRange word) {
    final line = doc.lineText(word.start.line);
    final query = line.substring(
      word.start.character,
      doc.caret.character.clamp(word.start.character, word.end.character),
    );
    final ranked =
        <(int, fx.CompletionItem)>[
          for (final item in source.items)
            if (score(query, item.filterText) case final rank?) (rank, item),
        ]..sort((a, b) {
          final rank = b.$1.compareTo(a.$1);
          return rank != 0 ? rank : a.$2.sortText.compareTo(b.$2.sortText);
        });
    if (ranked.isEmpty) {
      dismiss();
      return;
    }
    final items = ranked
        .take(completionMaxItems)
        .map((item) => item.$2)
        .toList(growable: false);
    final preferred = items.indexWhere((item) => item.preselect);
    _source = source;
    _path = doc.path;
    _revision = doc.revision;
    _show(CompletionState(items, preferred < 0 ? 0 : preferred, word, query));
  }

  void caretMoved() {
    final current = _state.value;
    if (current != null && !containsPosition(current.wordRange, doc.caret)) {
      dismiss();
    }
  }

  void move(int delta) {
    final current = _state.value;
    if (current != null) {
      select((current.selected + delta) % current.items.length);
    }
  }

  void select(int index) {
    final current = _state.value;
    if (current == null || index < 0 || index >= current.items.length) return;
    _show(
      CompletionState(current.items, index, current.wordRange, current.query),
    );
  }

  void _show(CompletionState current) {
    _state.value = current;
    _resolving?.cancel();
    _resolver.cancel();
    if (_resolver.supports(LspFeature.completionResolve)) {
      _resolving = Timer(
        completionResolveDelay,
        () => unawaited(_resolve(current)),
      );
    }
  }

  Future<void> _resolve(CompletionState current) async {
    final item = await _resolver.run(
      LspFeature.completionResolve,
      'completionItem/resolve',
      () => current.item.rawJson,
      (response) => bridge.parseCompletionItem(response: response),
    );
    if (_disposed || item == null || !identical(_state.value, current)) return;
    final items = List.of(current.items)..[current.selected] = item;
    _state.value = CompletionState(
      items,
      current.selected,
      current.wordRange,
      current.query,
    );
  }

  Future<void> accept({required bool replace}) async {
    final current = _state.value;
    if (current == null ||
        !doc.editable ||
        _revision != doc.revision ||
        _path != doc.path) {
      dismiss();
      return;
    }
    final item = current.item;
    var range = item.edit == null
        ? DocRange(current.wordRange.start, doc.caret)
        : fx.fromFxRange(item.edit!.range);
    if (replace &&
        range.end.line == current.wordRange.end.line &&
        comparePositions(range.end, current.wordRange.end) < 0) {
      range = DocRange(range.start, current.wordRange.end);
    }
    final text = item.edit?.newText ?? item.insertText;
    final snippet = item.isSnippet
        ? expandSnippet(text)
        : (text: text, caret: text.length);
    final main = fx.TextEdit(range: fx.toFxRange(range), newText: snippet.text);
    var caret = afterText(
      range.start,
      snippet.text.substring(0, snippet.caret),
    );
    final path = doc.path;
    final revision = doc.revision;
    dismiss();
    _accepting = true;
    try {
      List<fx.Change> changes;
      try {
        changes = await bridge.textEditsToChanges(
          edits: [main, ...item.additionalEdits],
        );
        if (item.isSnippet) caret = _shiftCaret(caret, range.start, changes);
      } on fx.IntelBridgeError catch (error) {
        if (error.code != 'overlapping_edits') rethrow;
        changes = [fx.Change(range: main.range, text: main.newText)];
      }
      if (!_disposed &&
          doc.editable &&
          doc.path == path &&
          doc.revision == revision) {
        await doc.applyLocalEdits(
          changes.map(fx.fromFxChange).toList(),
          caretAfter: item.isSnippet ? caret : null,
        );
      }
    } finally {
      _accepting = false;
    }
  }

  Pos _shiftCaret(Pos caret, Pos start, List<fx.Change> changes) {
    for (final change in changes) {
      final range = change.range;
      if (range == null) continue;
      final from = fx.fromFxPos(range.start);
      final end = fx.fromFxPos(range.end);
      if (comparePositions(from, start) >= 0) continue;
      final after = afterText(from, change.text);
      caret = Pos(
        caret.line + after.line - end.line,
        caret.line == end.line
            ? after.character + caret.character - end.character
            : caret.character,
      );
    }
    return caret;
  }

  void dismiss() {
    _typing?.cancel();
    _typing = null;
    _resolving?.cancel();
    _resolving = null;
    _request.cancel();
    _resolver.cancel();
    _source = null;
    _state.value = null;
  }

  void dispose() {
    dismiss();
    _disposed = true;
    _state.dispose();
  }
}
