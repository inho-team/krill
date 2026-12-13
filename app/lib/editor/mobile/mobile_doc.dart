import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../mobile/fleet.dart';
import '../../model/machine_state.dart';
import '../../model/protocol.dart';
import '../../src/rust/api/doc.dart' show HolderView;
import '../../src/rust/api/session.dart' show Session;
import '../../src/rust/api/watch/event.dart';
import '../document.dart';
import '../protocol.dart';
import '../rpc.dart';
import '../syntax.dart';

typedef DiagnosticsShift = void Function(String path, List<Change> changes);

/// Preserves the editor's subscriptions when Fleet replaces a paused connection.
class MobileEditorRpc extends ChangeNotifier implements EditorRpc {
  MobileEditorRpc(this.fleet, this.machineId) {
    fleet.addListener(_bind);
    _bind();
  }

  final Fleet fleet;
  final String machineId;
  final _events = StreamController<WatchEvent>.broadcast();
  final _reopened = StreamController<void>.broadcast();
  MachineState? _source, _lastLiveSource;
  StreamSubscription<WatchEvent>? _eventSub;
  StreamSubscription<void>? _reconnectSub;
  bool _connected = false;

  bool get connected => _connected;
  Stream<WatchEvent> get events => _events.stream;
  @override
  Stream<DocEvent> get docEvents => events.docEvents;
  @override
  Stream<void> get reconnected => _reopened.stream;

  void _bind() {
    final machine = fleet.machines[machineId];
    if (!identical(machine, _source)) {
      _source = machine;
      unawaited(_eventSub?.cancel());
      unawaited(_reconnectSub?.cancel());
      _eventSub = machine?.events.listen(_events.add);
      _reconnectSub = machine?.reconnected.listen(_reopened.add);
    }
    final connected = machine?.phase == ConnectionPhase.live;
    if (connected && !identical(machine, _lastLiveSource)) {
      if (_lastLiveSource != null) _reopened.add(null);
      _lastLiveSource = machine;
    }
    if (connected != _connected) {
      _connected = connected;
      notifyListeners();
    }
  }

  @override
  Future<T> rpc<T>(Future<T> Function(Session session) body) async {
    final machine = _source;
    if (!connected || machine == null) {
      throw const RpcFailure(-32004, 'unavailable');
    }
    final result = await machine.rpc(body);
    if (!identical(machine, _source)) {
      throw const RpcFailure(-32004, 'unavailable');
    }
    return result;
  }

  @override
  Future<JsonObject> call(String method, JsonObject params) async {
    final machine = _source;
    if (!connected || machine == null) {
      throw const RpcFailure(-32004, 'unavailable');
    }
    final result = await machine.call(method, params);
    if (!identical(machine, _source)) {
      throw const RpcFailure(-32004, 'unavailable');
    }
    return result;
  }

  @override
  void dispose() {
    fleet.removeListener(_bind);
    unawaited(_eventSub?.cancel());
    unawaited(_reconnectSub?.cancel());
    unawaited(_events.close());
    unawaited(_reopened.close());
    super.dispose();
  }
}

class MobileDoc extends ChangeNotifier {
  MobileDoc._(this.doc, this._machine, this._stable) {
    doc.addListener(_changed);
    (_stable ?? _machine).addListener(_changed);
    _reconnected = doc.rpc.reconnected.listen(
      (_) => unawaited(_reportReopen()),
    );
  }

  static Future<MobileDoc> open(
    MachineState machine,
    String path, {
    MobileEditorRpc? rpc,
    SyntaxHighlighterFactory syntax = rustSyntaxHighlighter,
    DiagnosticsShift? shift,
    void Function(String path)? removeDiagnostics,
  }) async {
    final doc = EditorDocument(
      path: path,
      rpc: rpc ?? MachineEditorRpc(machine),
      syntax: syntax,
      autoLease: false,
    );
    final mobile = MobileDoc._(doc, machine, rpc);
    mobile._removeDiagnostics = removeDiagnostics;
    doc.onRename = (from, _) => removeDiagnostics?.call(from);
    await doc.open();
    if (shift != null) {
      mobile._batches = doc.changeBatches.listen(
        (batch) => shift(doc.path, batch.changes),
      );
    }
    return mobile;
  }

  final EditorDocument doc;
  final MachineState _machine;
  final MobileEditorRpc? _stable;
  late final StreamSubscription<void> _reconnected;
  Future<void>? _closing;
  StreamSubscription<DocChangeBatch>? _batches;
  void Function(String path)? _removeDiagnostics;
  void Function(int version, HolderView? lease)? onReopened;

  bool get connected =>
      _stable?.connected ?? _machine.phase == ConnectionPhase.live;
  bool get deletedOnDisk => doc.diskState == DiskState.deletedOnDisk;
  String? get openError => doc.openErrorCode;

  void _changed() => notifyListeners();

  Future<void> _reportReopen() async {
    // Let EditorDocument's own stream listener start its resync first.
    await Future<void>.value();
    if (_closing != null || !connected) return;
    final synced = await doc.synchronizeEdits();
    if (_closing == null && connected && synced) {
      onReopened?.call(doc.version, doc.leaseHolder);
    }
  }

  Future<void> close() => _closing ??= _close();

  Future<void> _close() async {
    doc.removeListener(_changed);
    (_stable ?? _machine).removeListener(_changed);
    await _reconnected.cancel();
    await _batches?.cancel();
    try {
      await doc.close();
    } finally {
      _removeDiagnostics?.call(doc.path);
      doc.dispose();
      dispose();
    }
  }
}
