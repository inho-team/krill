import 'dart:async';

import '../diagnostics.dart';
import '../lsp/capabilities.dart';
import '../lsp/lsp_client.dart';
import '../lsp/lsp_status_model.dart';
import 'document_request.dart';
import 'intel_bridge.dart';
import 'intel_document.dart';

class PullDiagnostics {
  PullDiagnostics({
    required this.doc,
    required this.bridge,
    required this.diagnostics,
    required this.caps,
    required LspClient client,
    required LspStatusModel status,
  }) : _request = DocumentLspRequest(doc, client, caps, status) {
    caps.addListener(_capabilitiesChanged);
    _changes = doc.changes.listen((_) => _schedule());
    _capabilitiesChanged();
  }

  final IntelDocument doc;
  final IntelBridge bridge;
  final EditorDiagnostics diagnostics;
  final CapabilityRegistry caps;
  final DocumentLspRequest _request;
  late final StreamSubscription<Object?> _changes;
  Timer? _timer;
  bool _supported = false;

  void _capabilitiesChanged() {
    final supported = _request.supports(LspFeature.pullDiagnostics);
    if (_supported == supported) return;
    _supported = supported;
    if (supported) {
      refresh();
    } else {
      _timer?.cancel();
      _request.cancel();
    }
  }

  void _schedule() {
    _timer?.cancel();
    _request.cancel();
    if (_supported) _timer = Timer(const Duration(milliseconds: 400), refresh);
  }

  void refresh() {
    _timer?.cancel();
    if (_supported) unawaited(_fetch());
  }

  Future<void> _fetch() async {
    final response = await _request.run(
      LspFeature.pullDiagnostics,
      'textDocument/diagnostic',
      () => bridge.documentDiagnosticParams(
        path: doc.path,
        previousResultId: diagnostics.resultId(doc.path),
      ),
      (response) async => response,
    );
    if (response == null || !_supported) return;
    try {
      diagnostics.applyPull(doc.path, response);
    } on IntelBridgeError {
      // Malformed diagnostics leave the last accepted snapshot in place.
    }
  }

  void dispose() {
    _supported = false;
    _timer?.cancel();
    _request.cancel();
    caps.removeListener(_capabilitiesChanged);
    unawaited(_changes.cancel());
  }
}
