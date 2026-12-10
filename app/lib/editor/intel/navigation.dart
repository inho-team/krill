import 'dart:async';

import 'package:flutter/foundation.dart';

import '../../model/protocol.dart';
import '../lsp/capabilities.dart';
import '../lsp/lsp_client.dart';
import '../lsp/lsp_status_model.dart';
import '../protocol.dart';
import 'document_request.dart';
import 'intel_bridge.dart' as fx;
import 'intel_document.dart';
import 'word_range.dart';

abstract interface class EditorNavigator {
  Future<void> open(String path, {Pos? at});
}

enum NavigationMessage { noResults, outsideProject, failed }

class NavigationActions {
  NavigationActions({
    required IntelDocument doc,
    required LspClient client,
    required CapabilityRegistry caps,
    required LspStatusModel status,
    required this.bridge,
    required this.navigator,
    required this.onMessage,
    required this.onLocations,
  }) : _request = DocumentLspRequest(doc, client, caps, status);

  final DocumentLspRequest _request;
  final fx.IntelBridge bridge;
  final EditorNavigator navigator;
  final ValueChanged<NavigationMessage> onMessage;
  final void Function(String name, List<fx.Location> hits) onLocations;
  IntelDocument get doc => _request.doc;
  bool supports(LspFeature feature) => _request.supports(feature);

  Future<void> goTo(LspFeature kind, {Pos? at}) {
    final method = switch (kind) {
      LspFeature.definition => 'textDocument/definition',
      LspFeature.implementation => 'textDocument/implementation',
      LspFeature.typeDefinition => 'textDocument/typeDefinition',
      _ => throw ArgumentError.value(kind),
    };
    final position = at ?? doc.caret;
    return _lookup(
      kind,
      method,
      position,
      () =>
          bridge.positionParams(path: doc.path, position: fx.toFxPos(position)),
    );
  }

  Future<void> findReferences() {
    final at = doc.caret;
    return _lookup(
      LspFeature.references,
      'textDocument/references',
      at,
      () => bridge.referencesParams(
        path: doc.path,
        position: fx.toFxPos(at),
        includeDeclaration: false,
      ),
    );
  }

  Future<void> _lookup(
    LspFeature feature,
    String method,
    Pos at,
    String Function() params,
  ) async {
    final hits = await _request.run(
      feature,
      method,
      params,
      (response) => bridge.parseLocations(response: response),
      onFailure: (_) => onMessage(NavigationMessage.failed),
    );
    if (hits == null) return;
    if (hits.isEmpty) {
      onMessage(NavigationMessage.noResults);
    } else if (hits.length == 1) {
      await open(hits.single);
    } else {
      final word = wordAt(doc, at);
      final name = doc
          .lineText(at.line)
          .substring(word.start.character, word.end.character);
      onLocations(name, hits);
    }
  }

  Future<void> open(fx.Location location) =>
      openPath(location.path, at: fx.fromFxPos(location.range.start));

  Future<void> openPath(String path, {Pos? at}) async {
    try {
      await navigator.open(path, at: at);
    } on RpcFailure catch (error) {
      onMessage(
        EditorErrors.code(error) == EditorErrors.fsForbidden
            ? NavigationMessage.outsideProject
            : NavigationMessage.failed,
      );
    } catch (_) {
      onMessage(NavigationMessage.failed);
    }
  }

  void dispose() => _request.cancel();
}

class LocationsModel extends ChangeNotifier {
  LocationsModel(this.call);
  final JsonRpc call;
  Map<String, List<fx.Location>> byFile = {};
  final _previews = <String, Map<int, String>>{};
  final _reading = <String>{};
  String name = '';
  int count = 0;
  int _generation = 0;

  void setResults(String name, List<fx.Location> hits) {
    clear(notify: false);
    this.name = name;
    count = hits.length;
    for (final hit in hits) {
      byFile.putIfAbsent(hit.path, () => []).add(hit);
    }
    notifyListeners();
    unawaited(_preload(_generation));
  }

  Future<void> _preload(int generation) async {
    final paths = byFile.keys.take(50).toList();
    for (var i = 0; i < paths.length && generation == _generation; i += 4) {
      await Future.wait(paths.skip(i).take(4).map(load));
    }
  }

  String? preview(String path, int line) => _previews[path]?[line];

  Future<void> load(String path) async {
    final hits = byFile[path];
    if (hits == null || _previews.containsKey(path) || !_reading.add(path)) {
      return;
    }
    final generation = _generation;
    Map<int, String> lines = const {};
    try {
      final text = (await call('fs.read', {'path': path}))['text'] as String?;
      if (text != null && generation == _generation) {
        final wanted = hits.map((hit) => hit.range.start.line).toSet();
        lines = _excerptLines(text, wanted);
      }
    } catch (_) {
      // A result remains navigable when the preview cannot be read.
    }
    if (generation != _generation) return;
    _reading.remove(path);
    if (_previews.length >= 100) _previews.remove(_previews.keys.first);
    _previews[path] = lines;
    notifyListeners();
  }

  Map<int, String> _excerptLines(String text, Set<int> wanted) {
    final lines = <int, String>{};
    var start = 0;
    var line = 0;
    while (start <= text.length && wanted.isNotEmpty) {
      final next = text.indexOf('\n', start);
      final end = next < 0 ? text.length : next;
      if (wanted.remove(line)) {
        final size = (end - start).clamp(0, 350);
        final limit = utf16Column(text, start + size);
        lines[line] = text.substring(start, limit).trimRight();
      }
      if (next < 0) break;
      start = next + 1;
      line++;
    }
    return lines;
  }

  void clear({bool notify = true}) {
    _generation++;
    byFile = {};
    _previews.clear();
    _reading.clear();
    name = '';
    count = 0;
    if (notify) notifyListeners();
  }

  @override
  void dispose() {
    clear(notify: false);
    super.dispose();
  }
}
