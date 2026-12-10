import 'dart:convert';

import '../../model/protocol.dart';
import '../protocol.dart';

sealed class LspTarget {
  const LspTarget();
  const factory LspTarget.path(String path) = LspPathTarget;
  const factory LspTarget.workspace(String lang, String root) =
      LspWorkspaceTarget;

  JsonObject toJson() => switch (this) {
    LspPathTarget(:final path) => {'path': path},
    LspWorkspaceTarget(:final lang, :final root) => {
      'lang': lang,
      'root': root,
    },
  };
}

final class LspPathTarget extends LspTarget {
  const LspPathTarget(this.path);
  final String path;
}

final class LspWorkspaceTarget extends LspTarget {
  const LspWorkspaceTarget(this.lang, this.root);
  final String lang, root;
}

class LspCall {
  LspCall._(this.requestId, Future<String> result, this._call) {
    response = result.whenComplete(() => _finished = true);
  }

  final String requestId;
  late final Future<String> response;
  final JsonRpc _call;
  bool _finished = false;
  Future<void>? _cancelling;

  Future<void> cancel() async {
    if (!_finished) await (_cancelling ??= _cancel());
  }

  Future<void> _cancel() async {
    try {
      await _call('lsp.cancel', {'request_id': requestId});
    } catch (_) {
      // Stale responses are discarded even if the connection could not cancel.
    }
  }
}

class LspClient {
  const LspClient({required this._call, required this._newKey});

  final JsonRpc _call;
  final EditKey Function() _newKey;

  LspCall request(LspTarget target, String method, String paramsJson) {
    final id = _newKey().requestId;
    final params = jsonDecode(paramsJson);
    return LspCall._(id, _request(id, target, method, params), _call);
  }

  Future<String> _request(
    String id,
    LspTarget target,
    String method,
    Object? params,
  ) async {
    try {
      return jsonEncode(
        await _call('lsp.request', {
          'request_id': id,
          'target': target.toJson(),
          'method': method,
          'params': params,
        }),
      );
    } on RpcFailure catch (error) {
      final data = error.data is Map ? error.data as Map : const {};
      final reason = data['reason'] as String?;
      final lsp = data['lsp'];
      final code = lsp is Map ? lsp['code'] as int? : null;
      throw switch (EditorErrors.code(error)) {
        'lsp_cancelled' => const LspCancelled(),
        'lsp_unavailable' => LspUnavailable(reason),
        'lsp_not_installed' => LspNotInstalled(data['install'] as String?),
        'lsp_error' when code == -32601 => const LspMethodNotSupported(),
        'lsp_error' => LspFailure(code, reason, error.message),
        'doc_not_open' => const LspDocNotOpen(),
        _ => error,
      };
    }
  }

  Future<void> reply(
    String token, {
    Object? result,
    ({int code, String message})? error,
  }) async {
    await _call('lsp.reply', {
      'token': token,
      if (error == null)
        'result': result
      else
        'error': {'code': error.code, 'message': error.message},
    });
  }

  Future<List<LspServerStatus>> status() async {
    final payload = await _call('lsp.status', {});
    return [
      for (final json in (payload['servers'] as List).whereType<JsonObject>())
        ?LspServerStatus.fromJson(json),
    ];
  }

  Future<void> stop(String lang, String root) async {
    await _call('lsp.stop', {
      'key': _newKey().toJson(),
      'lang': lang,
      'root': root,
    });
  }
}

class LspCancelled implements Exception {
  const LspCancelled();
}

class LspUnavailable implements Exception {
  const LspUnavailable(this.reason);
  final String? reason;
}

class LspNotInstalled implements Exception {
  const LspNotInstalled(this.install);
  final String? install;
}

class LspMethodNotSupported implements Exception {
  const LspMethodNotSupported();
}

class LspFailure implements Exception {
  const LspFailure(this.lspCode, this.reason, this.message);
  final int? lspCode;
  final String? reason;
  final String message;
}

class LspDocNotOpen implements Exception {
  const LspDocNotOpen();
}

enum LspServerState { starting, running, restarting, failed, stopping }

class LspServerStatus {
  const LspServerStatus({
    required this.lang,
    required this.root,
    required this.server,
    required this.pid,
    required this.footprintBytes,
    required this.state,
    required this.lastUsed,
    this.capabilitiesJson,
  });

  final String lang, root, server;
  final int? pid;
  final int footprintBytes;
  final LspServerState state;
  final DateTime lastUsed;
  final String? capabilitiesJson;

  static LspServerStatus? fromJson(JsonObject json) {
    final state = LspServerState.values
        .where((s) => s.name == json['state'])
        .firstOrNull;
    if (state == null) return null;
    return LspServerStatus(
      lang: json['lang'] as String,
      root: json['root'] as String,
      server: json['server'] as String,
      pid: json['pid'] as int?,
      footprintBytes: json['footprint_bytes'] as int,
      state: state,
      lastUsed: DateTime.fromMillisecondsSinceEpoch(
        json['last_used'] as int,
        isUtc: true,
      ),
      capabilitiesJson: json['capabilities'] == null
          ? null
          : jsonEncode(json['capabilities']),
    );
  }
}
