import 'dart:async';

import '../lsp/capabilities.dart';
import '../lsp/lsp_client.dart';
import '../lsp/lsp_status_model.dart';
import 'intel_document.dart';

/// Keeps a single current position-dependent request and its decoding work.
class DocumentLspRequest {
  DocumentLspRequest(this.doc, this.client, this.caps, this.status);

  final IntelDocument doc;
  final LspClient client;
  final CapabilityRegistry caps;
  final LspStatusModel status;
  LspCall? _call;
  int _generation = 0;

  bool supports(LspFeature feature) {
    final lang = doc.lang;
    return lang != null &&
        !status.notInstalled.containsKey(serverLanguage(lang)) &&
        caps.supports(lang, feature);
  }

  void cancel() {
    _generation++;
    if (_call case final active?) unawaited(active.cancel());
    _call = null;
  }

  Future<T?> run<T>(
    LspFeature feature,
    String method,
    String Function() params,
    Future<T> Function(String response) decode, {
    void Function(Object error)? onFailure,
    void Function()? onStale,
  }) async {
    cancel();
    final generation = _generation;
    final lang = doc.lang;
    if (lang == null || !supports(feature)) return null;
    final path = doc.path;
    final revision = doc.revision;
    bool current() =>
        generation == _generation &&
        doc.path == path &&
        doc.revision == revision;
    try {
      if (!await doc.synchronizeEdits() || !current()) return null;
      final version = doc.version;
      final call = _call = client.request(doc.target, method, params());
      final response = await call.response;
      if (!current() || version != doc.version) {
        if (generation == _generation) onStale?.call();
        return null;
      }
      status.reportSuccess(lang);
      final result = await decode(response);
      if (!current() || version != doc.version) {
        if (generation == _generation) onStale?.call();
        return null;
      }
      return result;
    } on LspCancelled {
      return null;
    } catch (error) {
      if (current()) {
        if (error is LspMethodNotSupported) caps.markUnsupported(lang, feature);
        status.reportFailure(lang, error);
        onFailure?.call(error);
      }
      return null;
    } finally {
      if (generation == _generation) _call = null;
    }
  }
}
