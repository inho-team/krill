import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../desktop/fuzzy.dart';
import '../lsp/capabilities.dart';
import '../lsp/lsp_client.dart';
import '../lsp/lsp_status_model.dart';
import 'document_request.dart';
import 'intel_bridge.dart' as fx;
import 'intel_document.dart';

class SymbolEntry {
  const SymbolEntry(this.symbol, this.container);
  final fx.Symbol symbol;
  final String container;
}

List<SymbolEntry> documentSymbolEntries(List<fx.Symbol> flat) {
  final names = <String>[];
  return [for (final symbol in flat) _entry(symbol, names)];
}

SymbolEntry _entry(fx.Symbol symbol, List<String> parents) {
  final level = symbol.depth.clamp(0, parents.length);
  parents.removeRange(level, parents.length);
  final entry = SymbolEntry(symbol, parents.join(' › '));
  parents.add(symbol.name);
  return entry;
}

bool editorPathWithin(String child, String parent) {
  String normal(String path) {
    final slash = path.replaceAll(r'\', '/');
    final trimmed = slash.endsWith('/') && slash.length > 1
        ? slash.substring(0, slash.length - 1)
        : slash;
    return RegExp(r'^[A-Za-z]:|^//').hasMatch(trimmed)
        ? trimmed.toLowerCase()
        : trimmed;
  }

  final root = normal(parent);
  final path = normal(child);
  return path == root || path.startsWith(root.endsWith('/') ? root : '$root/');
}

List<LspTarget> workspaceTargets(
  List<LspServerStatus> servers,
  String spacePath,
) {
  final seen = <(String, String)>{};
  return [
    for (final s in servers)
      if (s.state == LspServerState.running &&
          (editorPathWithin(s.root, spacePath) ||
              editorPathWithin(spacePath, s.root)) &&
          seen.add((s.lang, s.root)))
        LspTarget.workspace(s.lang, s.root),
  ].take(3).toList();
}

enum SymbolPickerMode { document, workspace }

class SymbolPickerModel extends ChangeNotifier {
  SymbolPickerModel({
    required this.mode,
    required this.doc,
    required this.client,
    required this.bridge,
    required this.caps,
    required this.status,
    required this.spacePath,
  }) : _document = DocumentLspRequest(doc, client, caps, status) {
    if (mode == SymbolPickerMode.document) {
      unawaited(_loadDocument());
    } else {
      update('');
    }
  }

  final SymbolPickerMode mode;
  final IntelDocument doc;
  final LspClient client;
  final fx.IntelBridge bridge;
  final CapabilityRegistry caps;
  final LspStatusModel status;
  final String spacePath;
  final DocumentLspRequest _document;
  final _calls = <LspCall>[];
  List<SymbolEntry> _entries = const [];
  List<SymbolEntry> results = const [];
  String query = '';
  bool needsDocument = false;
  int _generation = 0;
  bool _disposed = false;
  Timer? _wait;

  void update(String value) {
    query = value;
    if (mode == SymbolPickerMode.document) {
      _filter();
      return;
    }
    _wait?.cancel();
    _cancelWorkspace();
    needsDocument = _targets().isEmpty;
    _entries = const [];
    _filter();
    if (!needsDocument) {
      final generation = _generation;
      _wait = Timer(
        const Duration(milliseconds: 150),
        () => unawaited(_workspace(generation)),
      );
    }
  }

  List<LspWorkspaceTarget> _targets() =>
      workspaceTargets(status.servers, spacePath)
          .whereType<LspWorkspaceTarget>()
          .where(
            (target) => caps.supports(target.lang, LspFeature.workspaceSymbol),
          )
          .toList();

  Future<void> _loadDocument() async {
    final response = await _document.run(
      LspFeature.documentSymbol,
      'textDocument/documentSymbol',
      () => bridge.documentParams(path: doc.path),
      (response) => bridge.parseSymbols(response: response),
    );
    if (response == null || _disposed) return;
    _entries = documentSymbolEntries(response);
    _filter();
  }

  Future<void> _workspace(int generation) async {
    final targets = _targets();
    final params = bridge.workspaceSymbolParams(query: query);
    final responses = await Future.wait([
      for (final target in targets) _request(target, params),
    ]);
    if (_disposed || _generation != generation) return;
    _calls.clear();
    needsDocument = responses.every((result) => result == null);
    _entries = [
      for (final result in responses)
        for (final symbol in result ?? const <fx.Symbol>[])
          SymbolEntry(symbol, ''),
    ];
    _filter();
  }

  Future<List<fx.Symbol>?> _request(
    LspWorkspaceTarget target,
    String params,
  ) async {
    final call = client.request(target, 'workspace/symbol', params);
    _calls.add(call);
    try {
      return await bridge.parseSymbols(response: await call.response);
    } on LspDocNotOpen {
      return null;
    } catch (error) {
      if (error is! LspCancelled && !_disposed) {
        status.reportFailure(target.lang, error);
      }
      return const [];
    }
  }

  void _filter() {
    if (query.isEmpty) {
      results = _entries.take(200).toList();
    } else {
      final ranked =
          <(int, int, SymbolEntry)>[
            for (var i = 0; i < _entries.length; i++)
              if (score(query, _entries[i].symbol.name) case final rank?)
                (rank, i, _entries[i]),
          ]..sort((a, b) {
            final rank = b.$1.compareTo(a.$1);
            return rank == 0 ? a.$2.compareTo(b.$2) : rank;
          });
      results = ranked.take(200).map((item) => item.$3).toList();
    }
    notifyListeners();
  }

  void _cancelWorkspace() {
    _generation++;
    for (final call in _calls) {
      unawaited(call.cancel());
    }
    _calls.clear();
  }

  @override
  void dispose() {
    _disposed = true;
    _wait?.cancel();
    _document.cancel();
    _cancelWorkspace();
    super.dispose();
  }
}
