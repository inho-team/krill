import 'dart:async';

import 'package:krill_app/editor/rpc.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';

class FakeEditorDaemon extends MachineState implements EditorRpc {
  FakeEditorDaemon({this.termsById = const {}})
    : super(open: () async => throw StateError('fixture'));

  final Map<int, TermInfo> termsById;
  final calls = <(String, JsonObject)>[];
  final replies = <String, FutureOr<JsonObject> Function(JsonObject)>{};
  final _events = StreamController<JsonObject>.broadcast();
  final _reconnected = StreamController<void>.broadcast();

  @override
  Map<int, TermInfo> get terms => termsById;
  @override
  ConnectionPhase get phase => ConnectionPhase.live;
  @override
  Stream<JsonObject> get rawEvents => _events.stream;
  @override
  Stream<void> get reconnected => _reconnected.stream;

  @override
  Future<void> start() async {}

  @override
  Future<JsonObject> call(String method, [JsonObject params = const {}]) async {
    calls.add((method, params));
    return await replies[method]?.call(params) ?? {};
  }

  void emitDoc(JsonObject event) => _events.add({'type': 'doc', ...event});
  void emitLsp(JsonObject event) => _events.add({'type': 'lsp', ...event});
  void emitReconnected() => _reconnected.add(null);

  @override
  void dispose() {
    unawaited(_events.close());
    unawaited(_reconnected.close());
    super.dispose();
  }
}
