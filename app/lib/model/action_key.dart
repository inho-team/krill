import 'dart:math';

import 'protocol.dart';

final _requestRandom = Random.secure();

/// Identifies one user action across attempts to send it.
class ActionKey {
  ActionKey()
    : requestId = List.generate(
        16,
        (_) => _requestRandom.nextInt(256).toRadixString(16).padLeft(2, '0'),
      ).join();

  final String requestId;

  /// Encodes the key for bot, wiki, and Inbox mutations.
  JsonObject wireKey() => {
    'caller': {'terminal': 0},
    'request_id': requestId,
  };
}

/// Retries an unavailable connection up to [retries] times with the same key.
Future<JsonObject> callOnce(
  JsonRpc call,
  String method,
  JsonObject Function(ActionKey) params, {
  ActionKey? key,
  int retries = 1,
}) async {
  final request = params(key ?? ActionKey());
  for (var attempt = 0; ; attempt++) {
    try {
      return await call(method, request);
    } on RpcFailure catch (error) {
      if (error.code != -32004 || attempt >= retries) rethrow;
    }
  }
}
