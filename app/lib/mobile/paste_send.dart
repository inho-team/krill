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
    sendPasteThenEnterRpc(<T>(body) => body(session), termId, text);

class PasteEnterFailure implements Exception {
  const PasteEnterFailure(this.cause);

  final Object cause;
}

Future<void> sendPasteThenEnterRpc(SessionRpc rpc, int termId, String text) =>
    pasteThenEnter(
      text: text,
      paste: (value) => _send(rpc, termId, '\x1b[200~$value\x1b[201~'),
      enter: () async {
        try {
          await sendPasteEnter(rpc, termId);
        } catch (error) {
          throw PasteEnterFailure(error);
        }
      },
    );

Future<void> sendPasteEnter(SessionRpc rpc, int termId) =>
    _send(rpc, termId, '\r');

Future<void> _send(SessionRpc rpc, int termId, String text) async {
  await rpc(
    (session) => session.sendBytes(id: termId, bytes: utf8.encode(text)),
  );
}
