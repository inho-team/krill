import 'dart:convert';

import 'package:flutter/foundation.dart';

import '../intel/intel_bridge.dart';
import 'lsp_client.dart';

enum LspFeature {
  completion,
  completionResolve,
  signatureHelp,
  hover,
  definition,
  implementation,
  typeDefinition,
  references,
  prepareRename,
  rename,
  codeAction,
  codeActionResolve,
  executeCommand,
  documentSymbol,
  workspaceSymbol,
  callHierarchy,
  typeHierarchy,
  formatting,
  rangeFormatting,
  inlayHint,
  semanticTokensFull,
  semanticTokensDelta,
  pullDiagnostics,
}

String serverLanguage(String lang) =>
    lang == 'javascript' ? 'typescript' : lang;

class ServerCapabilities {
  ServerCapabilities._(this._options);
  factory ServerCapabilities.parse(String capabilitiesJson) {
    final decoded = jsonDecode(capabilitiesJson);
    return ServerCapabilities._(
      decoded is Map<String, dynamic> ? decoded : const {},
    );
  }

  final Map<String, dynamic> _options;

  static const _providers = {
    LspFeature.completion: 'completionProvider',
    LspFeature.signatureHelp: 'signatureHelpProvider',
    LspFeature.hover: 'hoverProvider',
    LspFeature.definition: 'definitionProvider',
    LspFeature.implementation: 'implementationProvider',
    LspFeature.typeDefinition: 'typeDefinitionProvider',
    LspFeature.references: 'referencesProvider',
    LspFeature.rename: 'renameProvider',
    LspFeature.codeAction: 'codeActionProvider',
    LspFeature.executeCommand: 'executeCommandProvider',
    LspFeature.documentSymbol: 'documentSymbolProvider',
    LspFeature.workspaceSymbol: 'workspaceSymbolProvider',
    LspFeature.callHierarchy: 'callHierarchyProvider',
    LspFeature.typeHierarchy: 'typeHierarchyProvider',
    LspFeature.formatting: 'documentFormattingProvider',
    LspFeature.rangeFormatting: 'documentRangeFormattingProvider',
    LspFeature.inlayHint: 'inlayHintProvider',
    LspFeature.pullDiagnostics: 'diagnosticProvider',
  };

  static Object? _field(Object? value, String key) =>
      value is Map ? value[key] : null;
  Object? _option(String provider, String key) =>
      _field(_options[provider], key);

  bool supports(LspFeature feature) {
    final option = switch (feature) {
      LspFeature.completionResolve => _option(
        'completionProvider',
        'resolveProvider',
      ),
      LspFeature.codeActionResolve => _option(
        'codeActionProvider',
        'resolveProvider',
      ),
      LspFeature.prepareRename => _option('renameProvider', 'prepareProvider'),
      LspFeature.semanticTokensFull => _option(
        'semanticTokensProvider',
        'full',
      ),
      LspFeature.semanticTokensDelta => _field(
        _option('semanticTokensProvider', 'full'),
        'delta',
      ),
      _ => _options[_providers[feature]],
    };
    return option == true || option is Map;
  }

  List<String> _triggers(String provider, String key) {
    final option = _option(provider, key);
    return option is List
        ? List.unmodifiable(option.whereType<String>())
        : const [];
  }

  List<String> get completionTriggers =>
      _triggers('completionProvider', 'triggerCharacters');
  List<String> get signatureTriggers =>
      _triggers('signatureHelpProvider', 'triggerCharacters');
  List<String> get signatureRetriggers =>
      _triggers('signatureHelpProvider', 'retriggerCharacters');
}

typedef _CapabilitiesEntry = ({
  String json,
  String root,
  int? pid,
  ServerCapabilities caps,
  SemanticLegend? legend,
});

class CapabilityRegistry extends ChangeNotifier {
  Map<String, _CapabilitiesEntry> _entries = {};
  final _unsupported = <String, Set<LspFeature>>{};

  void updateFrom(List<LspServerStatus> servers, IntelBridge bridge) {
    final next = <String, _CapabilitiesEntry>{};
    final ordered = servers.toList()
      ..sort((a, b) => b.lastUsed.compareTo(a.lastUsed));
    for (final server in ordered) {
      final lang = serverLanguage(server.lang);
      final json = server.capabilitiesJson;
      if (server.state != LspServerState.running ||
          json == null ||
          next.containsKey(lang)) {
        continue;
      }
      final prior = _entries[lang];
      if (prior != null &&
          prior.json == json &&
          prior.root == server.root &&
          prior.pid == server.pid) {
        next[lang] = prior;
        continue;
      }
      if (prior != null) _unsupported.remove(lang);
      next[lang] = (
        json: json,
        root: server.root,
        pid: server.pid,
        caps: ServerCapabilities.parse(json),
        legend: bridge.semanticLegend(capabilitiesJson: json, lang: lang),
      );
    }
    if (mapEquals(_entries, next)) return;
    _entries = next;
    notifyListeners();
  }

  bool supports(String lang, LspFeature feature) {
    if (_unsupported[serverLanguage(lang)]?.contains(feature) ?? false) {
      return false;
    }
    return of(lang)?.supports(feature) ??
        !const {
          LspFeature.semanticTokensFull,
          LspFeature.semanticTokensDelta,
          LspFeature.pullDiagnostics,
        }.contains(feature);
  }

  ServerCapabilities? of(String lang) => _entries[serverLanguage(lang)]?.caps;
  SemanticLegend? legendOf(String lang) =>
      _entries[serverLanguage(lang)]?.legend;

  void markUnsupported(String lang, LspFeature feature) {
    if (_unsupported.putIfAbsent(serverLanguage(lang), () => {}).add(feature)) {
      notifyListeners();
    }
  }

  void clear() {
    if (_entries.isEmpty && _unsupported.isEmpty) return;
    _entries.clear();
    _unsupported.clear();
    notifyListeners();
  }
}
