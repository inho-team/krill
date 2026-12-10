import 'dart:async';

import '../../mobile/fleet.dart';
import '../../model/protocol.dart';
import '../diagnostics.dart';
import '../intel/intel_bridge.dart';
import 'mobile_doc.dart';

class MobileDiagnosticsFeed {
  MobileDiagnosticsFeed({
    required Stream<JsonObject> rawEvents,
    required void Function(JsonObject event) onLspEvent,
  }) : _events = rawEvents
           .where(
             (event) =>
                 event['type'] == 'lsp' &&
                 event['method'] == 'textDocument/publishDiagnostics' &&
                 event['token'] == null,
           )
           .listen(onLspEvent);

  final StreamSubscription<JsonObject> _events;

  void dispose() => unawaited(_events.cancel());
}

final _diagnosticsByFleet = Expando<Map<String, MobileDiagnostics>>();

/// Shares the native editor diagnostics store across open routes for one machine.
class MobileDiagnostics {
  MobileDiagnostics._(this._rpc, this.diagnostics) {
    _feed = MobileDiagnosticsFeed(
      rawEvents: _rpc.rawEvents,
      onLspEvent: diagnostics.onLspEvent,
    );
  }

  static MobileDiagnostics? retain(Fleet fleet, String machineId) {
    if (!RustIntelBridge.available) return null;
    final entries = _diagnosticsByFleet[fleet] ??= {};
    final active = entries.putIfAbsent(
      machineId,
      () => MobileDiagnostics._(
        MobileEditorRpc(fleet, machineId),
        EditorDiagnostics(const RustIntelBridge().newDiagnostics()),
      ),
    );
    active._references++;
    return active;
  }

  final MobileEditorRpc _rpc;
  final EditorDiagnostics diagnostics;
  late final MobileDiagnosticsFeed _feed;
  int _references = 0;

  void release() {
    if (--_references != 0) return;
    _diagnosticsByFleet[_rpc.fleet]?.remove(_rpc.machineId);
    _feed.dispose();
    _rpc.dispose();
    diagnostics.dispose();
  }
}
