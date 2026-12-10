import '../model/machine_state.dart';
import '../model/protocol.dart';
import 'protocol.dart';

abstract interface class EditorRpc {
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
  Future<JsonObject> call(String method, JsonObject params) =>
      machine.call(method, params);
}
