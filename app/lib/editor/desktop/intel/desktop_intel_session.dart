import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../../model/machine_state.dart';
import '../../../model/protocol.dart';
import '../../diagnostics.dart';
import '../../document.dart';
import '../../intel/document_request.dart';
import '../../intel/intel_bridge.dart';
import '../../intel/intel_document.dart';
import '../../intel/navigation.dart';
import '../../lsp/capabilities.dart';
import '../../lsp/lsp_client.dart';
import '../../lsp/lsp_events.dart';
import '../../lsp/lsp_status_model.dart';
import '../../run/run_targets_model.dart';
import '../quick_open.dart';
import 'editor_intel_pane.dart';
import 'lsp_status_bar.dart';
import 'server_requests.dart';

class DesktopIntelSession {
  DesktopIntelSession({
    required MachineState machine,
    this.bridge = const RustIntelBridge(),
    this.onMessage,
    this.onLocations,
    this.onHierarchy,
    this.workspaceRoot,
    this.onProblems,
    this.onSearch,
    this.onRun,
    VoidCallback? onServerEditExpired,
  }) : _machine = machine,
       client = LspClient(call: machine.call, newKey: nextEditKey) {
    status = LspStatusModel(client: client, caps: caps, bridge: bridge);
    diagnostics = EditorDiagnostics(bridge.newDiagnostics());
    locations = LocationsModel(call);
    quickOpen = QuickOpenModel(call);
    requests = DesktopServerRequests(
      bridge: bridge,
      applier: () => activePane?.applier,
      onExpired: onServerEditExpired,
    );
    _router = LspEventRouter(
      events: machine.rawEvents,
      client: client,
      diagnostics: diagnostics,
      requests: requests,
      status: status,
      acceptNotifications: () => _visible,
      onRefresh: (lang, root, method) {
        for (final pane in _panes) {
          pane.refreshLsp(lang, root, method);
        }
      },
      onShowMessage: (_, _, message, type) {
        if (_visible) onMessage?.call(message, type);
      },
    );
  }

  final MachineState _machine;
  final IntelBridge bridge;
  final LspClient client;
  final void Function(String message, int type)? onMessage;
  final VoidCallback? onLocations;
  final VoidCallback? onHierarchy;
  final String? Function()? workspaceRoot;
  final VoidCallback? onProblems;
  final ValueChanged<String>? onSearch;
  final Future<void> Function(RunTarget)? onRun;
  final caps = CapabilityRegistry();
  late final LspStatusModel status;
  late final EditorDiagnostics diagnostics;
  late final LocationsModel locations;
  late final QuickOpenModel quickOpen;
  late final LspEventRouter _router;
  late final DesktopServerRequests requests;
  final _attached =
      <
        EditorDocument,
        ({int count, RunTargetsModel? run, VoidCallback detach})
      >{};
  bool _visible = false;
  bool _disposed = false;
  final _panes = <EditorIntelPane>{};
  final inlayEnabled = ValueNotifier<bool>(true);
  static final dismissedInstallLanguages = <String>{};
  EditorIntelPane? _activePane;

  EditorIntelPane? get activePane =>
      _visible ? _activePane ?? _panes.firstOrNull : null;

  void activatePane(EditorIntelPane pane) {
    if (_panes.contains(pane)) _activePane = pane;
  }

  void registerPane(EditorIntelPane pane) => _panes.add(pane);

  void toggleInlays() {
    inlayEnabled.value = !inlayEnabled.value;
    for (final pane in _panes) {
      pane.inlays.setEnabled(inlayEnabled.value);
    }
  }

  void unregisterPane(EditorIntelPane pane) {
    requests.cancelPending(owner: pane.applier);
    _panes.remove(pane);
    if (_activePane == pane) _activePane = null;
  }

  void setVisible(bool visible) {
    if (_disposed || _visible == visible) return;
    _visible = visible;
    status.setVisible(visible);
    if (!visible) {
      requests.cancelPending();
      locations.clear();
      quickOpen.clear();
    }
  }

  JsonRpc get call => _machine.call;
  bool get disposed => _disposed;

  ({RunTargetsModel? run, VoidCallback detach}) attach(
    EditorDocument doc,
    IntelDocument intel,
  ) {
    quickOpen.remember(doc.path);
    final current = _attached[doc];
    final run = current == null ? _watchRunTargets(doc, intel) : current.run;
    final disposeDiagnostics = current == null
        ? diagnostics.attach(intel, retainOnDetach: true)
        : null;
    _attached[doc] = (
      count: (current?.count ?? 0) + 1,
      run: run,
      detach:
          current?.detach ??
          () {
            disposeDiagnostics?.call();
            if (run != null) {
              doc.removeListener(run.updatePath);
              run.dispose();
            }
          },
    );
    final lang = intel.lang;
    DocumentLspRequest? probe;
    if (current == null &&
        lang != null &&
        _visible &&
        serverForDocument(status.servers, lang, intel.path) == null) {
      probe = DocumentLspRequest(intel, client, caps, status);
      unawaited(
        probe.run(
          LspFeature.documentSymbol,
          'textDocument/documentSymbol',
          () => bridge.documentParams(path: intel.path),
          (response) async => response,
        ),
      );
    }
    status.setVisibleLanguages({
      for (final open in _attached.keys) ?bridge.langOf(path: open.path),
    });
    if (lang != null) status.refresh();
    return (
      run: run,
      detach: () {
        probe?.cancel();
        final entry = _attached[doc];
        if (entry == null) return;
        if (entry.count > 1) {
          _attached[doc] = (
            count: entry.count - 1,
            run: entry.run,
            detach: entry.detach,
          );
        } else {
          _attached.remove(doc);
          entry.detach();
        }
        status.setVisibleLanguages({
          for (final open in _attached.keys) ?bridge.langOf(path: open.path),
        });
      },
    );
  }

  RunTargetsModel? _watchRunTargets(EditorDocument doc, IntelDocument intel) {
    final root = workspaceRoot?.call();
    if (root == null || onRun == null) return null;
    final model = RunTargetsModel(
      doc: intel,
      bridge: bridge,
      call: call,
      root: root,
      tooLarge: () => doc.readOnlyReason == ReadOnlyReason.tooLarge,
    );
    doc.addListener(model.updatePath);
    return model;
  }

  void dispose() {
    _disposed = true;
    requests.cancelPending();
    unawaited(_router.close());
    for (final entry in _attached.values) {
      entry.detach();
    }
    _attached.clear();
    _panes.clear();
    inlayEnabled.dispose();
    _activePane = null;
    status.dispose();
    diagnostics.dispose();
    locations.dispose();
    quickOpen.dispose();
    caps.dispose();
  }
}
