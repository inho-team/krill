import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/desktop_intel_session.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';

import '../document_test.dart' show FakeEditorRpc;
import '../fakes.dart';

const _path = '/p/a.rs';

class _Diagnostics extends FakeDiagnosticsBackend {
  String nextMessage = '';

  @override
  String applyPublish({required String paramsJson}) {
    byPath[_path] = [fakeDiagnostic(0, 0, 0, 1, message: nextMessage)];
    return _path;
  }
}

class _Bridge extends FakeIntelBridge {
  final store = _Diagnostics();

  @override
  fx.DiagnosticsBackend newDiagnostics() => store;
}

class _Machine extends MachineState {
  _Machine() : super(watch: () => throw StateError('Unused connection'));

  final events = StreamController<JsonObject>.broadcast();

  @override
  Stream<JsonObject> get rawEvents => events.stream;

  @override
  Future<JsonObject> call(
    String method, [
    JsonObject params = const {},
  ]) async => {'servers': []};
}

void main() {
  testWidgets('diagnostics_survive_hidden_editor_and_accept_new_publications', (
    tester,
  ) async {
    final machine = _Machine();
    final bridge = _Bridge();
    final session = DesktopIntelSession(machine: machine, bridge: bridge);
    final doc = EditorDocument(
      path: _path,
      rpc: FakeEditorRpc(),
      autoLease: false,
    );
    final intel = FakeIntelDocument()..lang = null;
    addTearDown(() {
      session.dispose();
      doc.dispose();
      intel.batches.close();
      machine.events.close();
      machine.dispose();
    });

    void publish(String message) {
      bridge.store.nextMessage = message;
      machine.events.add({
        'type': 'lsp',
        'method': 'textDocument/publishDiagnostics',
        'params': const {},
      });
    }

    session.setVisible(true);
    final pane = session.attach(doc, intel);
    publish('Before the switch');
    await tester.pump();
    expect(
      session.diagnostics.forPath(_path).single.message,
      'Before the switch',
    );

    session.setVisible(false);
    pane.detach();
    expect(
      session.diagnostics.forPath(_path).single.message,
      'Before the switch',
    );

    publish('While the editor was hidden');
    await tester.pump();
    session.setVisible(true);
    final reopened = session.attach(doc, intel);
    expect(
      session.diagnostics.forPath(_path).single.message,
      'While the editor was hidden',
    );
    reopened.detach();
  });
}
