import 'dart:async';

import 'package:flutter/foundation.dart';

import '../lsp/capabilities.dart';
import '../lsp/lsp_client.dart';
import '../lsp/lsp_status_model.dart';
import 'document_request.dart';
import 'intel_bridge.dart' as fx;
import 'intel_document.dart';

enum HierarchyKind { calls, types }

enum HierarchyDirection { incoming, outgoing, supertypes, subtypes }

class HierarchyNode {
  HierarchyNode(this.item, {this.parent, this.ranges = const []});
  final fx.HierarchyItem item;
  final HierarchyNode? parent;
  final List<fx.Range> ranges;
  List<HierarchyNode>? children;
  bool loading = false;
  bool get recursive {
    for (var ancestor = parent; ancestor != null; ancestor = ancestor.parent) {
      if (ancestor.item.path == item.path &&
          ancestor.item.selectionRange == item.selectionRange) {
        return true;
      }
    }
    return false;
  }
}

class HierarchyModel extends ChangeNotifier {
  HierarchyModel({
    required this.doc,
    required this.client,
    required this.caps,
    required this.status,
    required this.bridge,
  }) : _prepare = DocumentLspRequest(doc, client, caps, status);

  final IntelDocument doc;
  final LspClient client;
  final CapabilityRegistry caps;
  final LspStatusModel status;
  final fx.IntelBridge bridge;
  final DocumentLspRequest _prepare;
  final _pending = <HierarchyNode, DocumentLspRequest>{};
  List<HierarchyNode> roots = const [];
  HierarchyKind kind = HierarchyKind.calls;
  HierarchyDirection direction = HierarchyDirection.incoming;
  bool loading = false;
  int _generation = 0;
  int _nodes = 0;

  LspFeature get _feature => kind == HierarchyKind.calls
      ? LspFeature.callHierarchy
      : LspFeature.typeHierarchy;

  Future<void> start(HierarchyKind kind) async {
    _clearRequests();
    final generation = _generation;
    this.kind = kind;
    direction = kind == HierarchyKind.calls
        ? HierarchyDirection.incoming
        : HierarchyDirection.supertypes;
    roots = const [];
    loading = true;
    notifyListeners();
    final method = kind == HierarchyKind.calls
        ? 'textDocument/prepareCallHierarchy'
        : 'textDocument/prepareTypeHierarchy';
    final at = doc.caret;
    final result = await _prepare.run(
      _feature,
      method,
      () => bridge.positionParams(path: doc.path, position: fx.toFxPos(at)),
      (response) => bridge.parseHierarchyItems(response: response),
    );
    if (generation != _generation) return;
    roots = [
      for (final item in (result ?? const <fx.HierarchyItem>[]).take(2000))
        HierarchyNode(item),
    ];
    _nodes = roots.length;
    loading = false;
    notifyListeners();
  }

  Future<void> expand(HierarchyNode node) async {
    if (node.recursive ||
        node.children != null ||
        node.loading ||
        _pending.length >= 16) {
      return;
    }
    final capacity = 2000 - _nodes;
    if (capacity <= 0) return;
    final request = DocumentLspRequest(doc, client, caps, status);
    _pending[node] = request;
    node.loading = true;
    notifyListeners();
    final call = switch (direction) {
      HierarchyDirection.incoming => 'callHierarchy/incomingCalls',
      HierarchyDirection.outgoing => 'callHierarchy/outgoingCalls',
      HierarchyDirection.supertypes => 'typeHierarchy/supertypes',
      HierarchyDirection.subtypes => 'typeHierarchy/subtypes',
    };
    final calls = kind == HierarchyKind.calls;
    final incoming = direction == HierarchyDirection.incoming;
    final result = await request.run<List<fx.CallSite>>(
      _feature,
      call,
      () => bridge.hierarchyItemParams(itemJson: node.item.rawJson),
      (response) async => calls
          ? await bridge.parseCalls(response: response, incoming: incoming)
          : (await bridge.parseHierarchyItems(response: response))
                .map((item) => fx.CallSite(item: item, ranges: const []))
                .toList(),
    );
    if (_pending.remove(node) != request) return;
    node.loading = false;
    node.children = result == null
        ? null
        : [
            for (final call in result.take(2000 - _nodes))
              HierarchyNode(call.item, parent: node, ranges: call.ranges),
          ];
    _nodes += node.children?.length ?? 0;
    notifyListeners();
  }

  void flip() {
    if (loading) return;
    _clearRequests();
    direction = switch (direction) {
      HierarchyDirection.incoming => HierarchyDirection.outgoing,
      HierarchyDirection.outgoing => HierarchyDirection.incoming,
      HierarchyDirection.supertypes => HierarchyDirection.subtypes,
      HierarchyDirection.subtypes => HierarchyDirection.supertypes,
    };
    final viewed = roots
        .where((node) => node.loading || node.children != null)
        .toList();
    for (final root in roots) {
      root.children = null;
      root.loading = false;
    }
    _nodes = roots.length;
    notifyListeners();
    for (final root in viewed) {
      unawaited(expand(root));
    }
  }

  void _clearRequests() {
    _generation++;
    _prepare.cancel();
    for (final pending in _pending.values) {
      pending.cancel();
    }
    _pending.clear();
  }

  @override
  void dispose() {
    _clearRequests();
    super.dispose();
  }
}
