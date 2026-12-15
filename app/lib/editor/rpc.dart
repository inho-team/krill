import '../model/machine_state.dart';
import '../model/protocol.dart';
import '../src/rust/api/session.dart' show Session;
import 'protocol.dart';

abstract interface class EditorRpc {
  /// Runs a typed bridge call; same shape as [SessionRpc].
  Future<T> rpc<T>(Future<T> Function(Session session) body);
  Future<JsonObject> call(String method, JsonObject params);
  Stream<DocEvent> get docEvents;
  Stream<void> get reconnected;
}

class MachineEditorRpc implements EditorRpc {
  MachineEditorRpc(this.machine);

  final MachineState machine;

  @override
  Stream<DocEvent> get docEvents => machine.docEvents;

  @override
  Stream<void> get reconnected => machine.reconnected;

  @override
  Future<T> rpc<T>(Future<T> Function(Session session) body) =>
      machine.rpc(body);

  @override
  Future<JsonObject> call(String method, JsonObject params) =>
      machine.call(method, params);
}
