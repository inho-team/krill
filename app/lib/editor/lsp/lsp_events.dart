import 'dart:async';

import '../../model/protocol.dart';
import '../diagnostics.dart';
import 'lsp_client.dart';
import 'lsp_status_model.dart';

abstract interface class ServerRequestHandler {
  Future<Object?> handle(String method, Object? params);
}

class NullServerRequests implements ServerRequestHandler {
  const NullServerRequests();

  @override
  Future<Object?> handle(String method, Object? params) async => null;
}

class LspEventRouter {
  LspEventRouter({
    required Stream<JsonObject> events,
    required this._client,
    required this._diagnostics,
    required this._requests,
    required this._status,
    this.onShowMessage,
    this.onRefresh,
    this.acceptNotifications,
  }) {
    _subscription = events.listen(_route);
  }

  final LspClient _client;
  final EditorDiagnostics _diagnostics;
  final ServerRequestHandler _requests;
  final LspStatusModel _status;
  final bool Function()? acceptNotifications;
  final void Function(String lang, String root, String message, int type)?
  onShowMessage;
  final void Function(String lang, String root, String method)? onRefresh;
  late final StreamSubscription<JsonObject> _subscription;

  Future<void> close() => _subscription.cancel();

  void _route(JsonObject event) {
    if (event['type'] != 'lsp' || event['method'] is! String) return;
    final method = event['method'] as String;
    final raw = event['params'];
    if (event['token'] case final String token) {
      unawaited(_reply(token, method, raw));
      return;
    }
    if (method == 'textDocument/publishDiagnostics') {
      _publish(event);
      return;
    }
    if (acceptNotifications?.call() == false) return;
    final lang = event['lang'] as String? ?? '';
    final root = event['root'] as String? ?? '';
    final params = raw is JsonObject ? raw : const <String, dynamic>{};
    switch (method) {
      case 'window/showMessage':
        if (params['message'] case final String message) {
          onShowMessage?.call(lang, root, message, params['type'] as int? ?? 3);
        }
      case r'$/progress':
        _progress(lang, root, params['value']);
      case 'workspace/semanticTokens/refresh':
      case 'workspace/inlayHint/refresh':
      case 'workspace/codeLens/refresh':
      case 'workspace/diagnostic/refresh':
        onRefresh?.call(lang, root, method);
    }
  }

  void _publish(JsonObject event) {
    try {
      _diagnostics.onLspEvent(event);
    } catch (_) {
      // A malformed server notification must not stop routing the stream.
    }
  }

  void _progress(String lang, String root, Object? value) {
    if (value is! JsonObject) return;
    switch (value['kind']) {
      case 'end':
        _status.reportProgress(lang, root, null);
      case 'begin':
      case 'report':
        final parts = <String>[
          if (value['title'] case final String title when title.isNotEmpty)
            title,
          if (value['message'] case final String message
              when message.isNotEmpty)
            message,
          if (value['percentage'] case final num amount) '$amount%',
        ];
        if (parts.isNotEmpty) {
          _status.reportProgress(lang, root, parts.join(' '));
        }
    }
  }

  Future<void> _reply(String token, String method, Object? params) async {
    Object? result;
    try {
      result = await _requests.handle(method, params);
    } catch (_) {
      // A server request always gets a reply, even if its handler fails.
    }
    try {
      await _client.reply(token, result: result);
    } catch (_) {
      // When this connection is gone, the daemon rejects its outstanding requests.
    }
  }
}
