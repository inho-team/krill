import 'dart:async';

import 'package:krill_app/model/protocol.dart';

class FakeRpc {
  final List<(String, JsonObject)> calls = [];
  final StreamController<JsonObject> events = StreamController.broadcast();
  final Map<String, Object Function(JsonObject)> _answers = {};

  void reply(String method, Object Function(JsonObject) answer) {
    _answers[method] = answer;
  }

  Future<JsonObject> call(String method, JsonObject params) async {
    calls.add((method, params));
    final answer = _answers[method];
    if (answer == null) throw StateError('No reply configured for $method');
    final result = answer(params);
    if (result is JsonObject) return result;
    throw result;
  }
}
