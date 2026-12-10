import 'dart:async';

import '../document.dart';
import '../lsp/capabilities.dart';
import '../lsp/lsp_client.dart';
import '../lsp/lsp_status_model.dart';
import 'document_request.dart';
import 'intel_bridge.dart' as fx;
import 'intel_document.dart';
import 'line_decorations.dart';

class SemanticTokensController {
  SemanticTokensController({
    required this.doc,
    required this.bridge,
    required this.caps,
    required this.decorations,
    required LspClient client,
    required LspStatusModel status,
  }) : _request = DocumentLspRequest(doc, client, caps, status) {
    _changes = doc.changes.listen(_changed);
    caps.addListener(_capabilities);
    _capabilities();
  }

  final IntelDocument doc;
  final fx.IntelBridge bridge;
  final CapabilityRegistry caps;
  final IntelDecorations decorations;
  final DocumentLspRequest _request;
  late final StreamSubscription<Object?> _changes;
  fx.SemanticLegend? _legend;
  fx.SemanticTokens? _previous;
  Timer? _wait;
  int _generation = 0;

  void _capabilities() {
    final lang = doc.lang;
    final next = lang == null ? null : caps.legendOf(lang);
    if (identical(next, _legend)) return;
    _legend = next;
    _previous = null;
    if (next == null) {
      _cancel();
      decorations.setSemantic(const {});
    } else {
      refresh();
    }
  }

  void _changed(DocChangeBatch batch) {
    _cancel();
    for (final change in batch.changes) {
      final range = change.range;
      if (range == null) {
        decorations.setSemantic(const {});
      } else {
        decorations.clearSemanticLines(
          range.start.line,
          range.end.line,
          '\n'.allMatches(change.text).length -
              range.end.line +
              range.start.line,
        );
      }
    }
    if (_legend != null) {
      _wait = Timer(
        const Duration(milliseconds: 500),
        () => unawaited(_load(delta: true)),
      );
    }
  }

  void refresh() {
    _cancel();
    if (_legend != null) unawaited(_load(delta: false));
  }

  void _cancel() {
    _generation++;
    _wait?.cancel();
    _request.cancel();
  }

  Future<void> _load({required bool delta}) async {
    final generation = _generation;
    final legend = _legend;
    if (legend == null) return;
    final old = _previous;
    final id = delta && _request.supports(LspFeature.semanticTokensDelta)
        ? old?.resultId
        : null;
    var badDelta = false;
    final result = await _request.run(
      id == null
          ? LspFeature.semanticTokensFull
          : LspFeature.semanticTokensDelta,
      id == null
          ? 'textDocument/semanticTokens/full'
          : 'textDocument/semanticTokens/full/delta',
      () => id == null
          ? bridge.documentParams(path: doc.path)
          : bridge.semanticTokensDeltaParams(
              path: doc.path,
              previousResultId: id,
            ),
      (response) async {
        final tokens = await bridge.parseSemanticTokens(
          response: response,
          previous: id == null ? const [] : old!.data,
        );
        final lines = tokens == null
            ? const <fx.LineSpans>[]
            : await bridge.decodeSemantic(legend: legend, data: tokens.data);
        return (tokens, lines);
      },
      onFailure: (error) {
        badDelta =
            error is fx.IntelBridgeError && error.code == 'bad_semantic_delta';
      },
    );
    if (_generation != generation) return;
    if (id != null && badDelta) {
      await _load(delta: false);
      return;
    }
    if (result == null) return;
    _previous = result.$1;
    decorations.setSemantic({
      for (final line in result.$2) line.line: line.spans,
    });
  }

  void dispose() {
    _cancel();
    caps.removeListener(_capabilities);
    unawaited(_changes.cancel());
  }
}
