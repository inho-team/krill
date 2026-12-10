import 'dart:async';

import 'package:flutter/foundation.dart';

import '../intel/intel_bridge.dart';
import 'capabilities.dart';
import 'lsp_client.dart';

typedef Clock = DateTime Function();

class LspStatusModel extends ChangeNotifier {
  LspStatusModel({
    required this._client,
    required this._caps,
    required this._bridge,
    Clock? clock,
  }) : _clock = clock ?? DateTime.now;

  final LspClient _client;
  final CapabilityRegistry _caps;
  final IntelBridge _bridge;
  final Clock _clock;

  List<LspServerStatus> servers = const [];
  final notInstalled = <String, String?>{};
  final progress = <String, String>{};
  final _observedSuccess = <String>{};
  Set<String> _visibleLanguages = const {};
  bool _visible = false;
  bool _disposed = false;
  int _generation = 0;
  DateTime? _lastRefresh;
  Timer? _scheduled, _startup, _memory;

  void setVisible(bool visible) {
    if (_visible == visible || _disposed) return;
    _visible = visible;
    if (visible) {
      _memory = Timer.periodic(const Duration(seconds: 30), (_) => refresh());
      refresh();
    } else {
      _reset();
      notifyListeners();
    }
  }

  void setVisibleLanguages(Set<String> languages) {
    _visibleLanguages = languages.map(serverLanguage).toSet();
    _pollStarting();
  }

  void refresh() {
    if (!_visible || _disposed) return;
    final last = _lastRefresh;
    final now = _clock();
    final remaining = last == null
        ? Duration.zero
        : const Duration(seconds: 1) - now.difference(last);
    if (remaining > Duration.zero) {
      _scheduled ??= Timer(remaining, () {
        _scheduled = null;
        refresh();
      });
      return;
    }
    _scheduled?.cancel();
    _scheduled = null;
    _lastRefresh = now;
    unawaited(_getStatus(++_generation));
  }

  Future<void> _getStatus(int generation) async {
    try {
      final result = await _client.status();
      if (!_visible || _disposed || generation != _generation) return;
      servers = List.unmodifiable(result);
      for (final server in servers) {
        if (server.state == LspServerState.running) {
          notInstalled.remove(serverLanguage(server.lang));
        }
      }
      _caps.updateFrom(servers, _bridge);
      _pollStarting();
      notifyListeners();
    } catch (_) {
      // Reconnection and user actions can request fresh status.
    }
  }

  void _pollStarting() {
    final starting =
        _visible &&
        servers.any(
          (server) =>
              _visibleLanguages.contains(serverLanguage(server.lang)) &&
              (server.state == LspServerState.starting ||
                  server.state == LspServerState.restarting),
        );
    if (starting) {
      _startup ??= Timer.periodic(const Duration(seconds: 2), (_) => refresh());
    } else {
      _startup?.cancel();
      _startup = null;
    }
  }

  void reportFailure(String lang, Object error) {
    if (error is LspNotInstalled) {
      reportNotInstalled(lang, error.install);
    } else if (error is LspUnavailable ||
        (error is LspFailure && error.reason == 'timeout')) {
      refresh();
    }
  }

  void reportNotInstalled(String lang, String? install) {
    if (!_visible || _disposed) return;
    final key = serverLanguage(lang);
    if (!notInstalled.containsKey(key) || notInstalled[key] != install) {
      notInstalled[key] = install;
      notifyListeners();
    }
    refresh();
  }

  void reportSuccess(String lang) {
    if (!_visible || _disposed) return;
    final key = serverLanguage(lang);
    if (notInstalled.containsKey(key)) {
      notInstalled.remove(key);
      notifyListeners();
    }
    if (_caps.of(key) == null && _observedSuccess.add(key)) refresh();
  }

  void reportProgress(String lang, String root, String? message) {
    if (!_visible || _disposed) return;
    final key = '$lang|$root';
    if (message == null) {
      progress.remove(key);
      refresh();
    } else {
      progress[key] = message;
    }
    notifyListeners();
  }

  Future<void> stop(LspServerStatus server) async {
    await _client.stop(server.lang, server.root);
    refresh();
  }

  void _reset() {
    _generation++;
    _lastRefresh = null;
    _scheduled?.cancel();
    _scheduled = null;
    _startup?.cancel();
    _startup = null;
    _memory?.cancel();
    _memory = null;
    servers = const [];
    progress.clear();
    notInstalled.clear();
    _observedSuccess.clear();
    _caps.clear();
  }

  @override
  void dispose() {
    _disposed = true;
    _reset();
    super.dispose();
  }
}
