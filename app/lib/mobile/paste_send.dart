import 'dart:async';
import 'dart:convert';

import '../model/protocol.dart';
import '../src/rust/api/session.dart';

Future<void> pasteThenEnter({
  required String text,
  required FutureOr<void> Function(String) paste,
  required FutureOr<void> Function() enter,
}) async {
  await paste(text);
  await enter();
}

Future<void> sendPasteThenEnter(Session session, int termId, String text) =>
    sendPasteThenEnterRpc(
      (method, params) async {
        await session.call(method: method, paramsJson: jsonEncode(params));
        return {};
      },
      termId,
      text,
    );

class PasteEnterFailure implements Exception {
  const PasteEnterFailure(this.cause);

  final Object cause;
}

Future<void> sendPasteThenEnterRpc(JsonRpc call, int termId, String text) =>
    pasteThenEnter(
      text: text,
      paste: (value) => _send(call, termId, '\x1b[200~$value\x1b[201~'),
      enter: () async {
        try {
          await sendPasteEnter(call, termId);
        } catch (error) {
          throw PasteEnterFailure(error);
        }
      },
    );

Future<void> sendPasteEnter(JsonRpc call, int termId) =>
    _send(call, termId, '\r');

Future<void> _send(JsonRpc call, int termId, String text) async {
  await call('send', {
    'id': termId,
    'bytes_b64': base64Encode(utf8.encode(text)),
  });
}
