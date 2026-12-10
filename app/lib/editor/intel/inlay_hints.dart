import 'dart:async';

import 'package:flutter/foundation.dart';

import '../desktop/intel/editor_geometry.dart';
import '../lsp/capabilities.dart';
import '../lsp/lsp_client.dart';
import '../lsp/lsp_status_model.dart';
import '../protocol.dart';
import 'document_request.dart';
import 'intel_bridge.dart' as fx;
import 'intel_document.dart';

class InlayHintsController extends ChangeNotifier {
  InlayHintsController({
    required this.doc,
    required this.geometry,
    required this.bridge,
    required this.caps,
    required LspClient client,
    required LspStatusModel status,
    this.enabled = true,
  }) : _request = DocumentLspRequest(doc, client, caps, status) {
    _scroll = geometry.scroll..addListener(schedule);
    _changes = doc.changes.listen((_) {
      _clear();
      schedule();
    });
    caps.addListener(schedule);
    schedule();
  }

  final IntelDocument doc;
  final EditorGeometry geometry;
  final fx.IntelBridge bridge;
  final CapabilityRegistry caps;
  final DocumentLspRequest _request;
  late final Listenable _scroll;
  late final StreamSubscription<Object?> _changes;
  Timer? _timer;
  bool enabled;
  Map<int, List<fx.InlayHint>> byLine = const {};

  void setEnabled(bool enabled) {
    if (this.enabled == enabled) return;
    this.enabled = enabled;
    if (!enabled) _clear();
    schedule();
  }

  void _clear() {
    if (byLine.isEmpty) return;
    byLine = const {};
    notifyListeners();
  }

  void schedule() {
    _timer?.cancel();
    _request.cancel();
    if (enabled && _request.supports(LspFeature.inlayHint)) {
      _timer = Timer(const Duration(milliseconds: 300), refresh);
    }
  }

  void refresh() {
    _timer?.cancel();
    if (enabled) unawaited(_load());
  }

  Future<void> _load() async {
    final visible = geometry.visibleLines;
    if (visible == null || doc.lineCount == 0) return;
    final first = (visible.first - 20).clamp(0, doc.lineCount - 1);
    final last = (visible.last + 20).clamp(first, doc.lineCount - 1);
    final range = DocRange(Pos(first, 0), Pos(last, doc.lineText(last).length));
    final hints = await _request.run(
      LspFeature.inlayHint,
      'textDocument/inlayHint',
      () => bridge.rangeParams(path: doc.path, range: fx.toFxRange(range)),
      (response) => bridge.parseInlayHints(response: response),
    );
    if (!enabled || hints == null) return;
    final next = <int, List<fx.InlayHint>>{};
    for (final hint in hints.take(1000)) {
      final line = hint.position.line;
      if (line >= first && line <= last) {
        next.putIfAbsent(line, () => []).add(hint);
      }
    }
    byLine = next;
    notifyListeners();
  }

  @override
  void dispose() {
    enabled = false;
    _timer?.cancel();
    _request.cancel();
    caps.removeListener(schedule);
    _scroll.removeListener(schedule);
    unawaited(_changes.cancel());
    super.dispose();
  }
}
