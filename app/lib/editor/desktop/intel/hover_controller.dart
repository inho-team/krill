import 'dart:async';

import 'package:flutter/foundation.dart' show ValueListenable;
import 'package:flutter/widgets.dart';

import '../../diagnostics.dart';
import '../../intel/document_request.dart';
import '../../intel/intel_bridge.dart' as fx;
import '../../intel/intel_document.dart';
import '../../intel/markup_view.dart';
import '../../intel/word_range.dart';
import '../../lsp/capabilities.dart';
import '../../lsp/lsp_client.dart';
import '../../lsp/lsp_status_model.dart';
import '../../protocol.dart';
import 'editor_geometry.dart';

const hoverDelay = Duration(milliseconds: 500);
const hoverHideGrace = Duration(milliseconds: 300);

class HoverState {
  const HoverState(this.range, this.blocks, this.diagnostics);
  final DocRange range;
  final List<MarkupBlock> blocks;
  final List<fx.Diagnostic> diagnostics;
}

class HoverController {
  HoverController({
    required this.doc,
    required this.geometry,
    required this.diagnostics,
    required this.bridge,
    required LspClient client,
    required CapabilityRegistry caps,
    required LspStatusModel status,
  }) : _request = DocumentLspRequest(doc, client, caps, status) {
    geometry.scroll.addListener(dismiss);
  }

  final IntelDocument doc;
  final EditorGeometry geometry;
  final EditorDiagnostics diagnostics;
  final fx.IntelBridge bridge;
  final DocumentLspRequest _request;
  final _state = ValueNotifier<HoverState?>(null);
  ValueListenable<HoverState?> get state => _state;
  Timer? _wait, _hide;
  DocRange? _word;
  String? _path;
  int? _revision;
  int _generation = 0;

  void pointerMoved(Offset global) {
    _hide?.cancel();
    final position = geometry.positionAt(global);
    if (position == null) {
      pointerExited();
      return;
    }
    final word = wordAt(doc, position);
    final previous = _word;
    if (previous != null &&
        _revision == doc.revision &&
        _path == doc.path &&
        comparePositions(previous.start, word.start) == 0 &&
        comparePositions(previous.end, word.end) == 0) {
      return;
    }
    dismiss();
    _track(word);
    final generation = _generation;
    _wait = Timer(
      hoverDelay,
      () => unawaited(_lookup(position, word, generation)),
    );
  }

  void pointerExited() {
    _hide?.cancel();
    _hide = Timer(hoverHideGrace, dismiss);
  }

  void popupEntered() => _hide?.cancel();
  void popupExited() => pointerExited();

  void showAtCaret() {
    dismiss();
    final at = doc.caret;
    final word = wordAt(doc, at);
    _track(word);
    unawaited(_lookup(at, word, _generation));
  }

  void _track(DocRange word) {
    _word = word;
    _path = doc.path;
    _revision = doc.revision;
  }

  Future<void> _lookup(Pos position, DocRange word, int generation) async {
    final items = diagnostics
        .forPath(doc.path)
        .where(
          (diagnostic) =>
              containsPosition(fx.fromFxRange(diagnostic.range), position),
        )
        .toList();
    if (items.isNotEmpty) _state.value = HoverState(word, const [], items);
    final result = await _request.run(
      LspFeature.hover,
      'textDocument/hover',
      () =>
          bridge.positionParams(path: doc.path, position: fx.toFxPos(position)),
      (response) => bridge.parseHover(response: response),
    );
    if (generation != _generation ||
        _revision != doc.revision ||
        _path != doc.path ||
        result == null) {
      return;
    }
    final range = result.range == null ? word : fx.fromFxRange(result.range!);
    final blocks = parseMarkdown(result.markdown);
    if (blocks.isNotEmpty || items.isNotEmpty) {
      _state.value = HoverState(range, blocks, items);
    }
  }

  void dismiss() {
    _generation++;
    _wait?.cancel();
    _hide?.cancel();
    _request.cancel();
    _word = null;
    _state.value = null;
  }

  void dispose() {
    geometry.scroll.removeListener(dismiss);
    dismiss();
    _state.dispose();
  }
}
