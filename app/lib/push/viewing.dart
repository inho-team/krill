import 'dart:async';

import 'package:flutter/widgets.dart';

import '../model/protocol.dart';
import '../src/rust/api/push.dart';

typedef PushView = ({String machine, String kind, int id});

/// Tracks the destination on the top route, including when a route covers it.
class PushViewingObserver extends NavigatorObserver {
  final current = ValueNotifier<PushView?>(null);

  @override
  void didChangeTop(Route<dynamic> topRoute, Route<dynamic>? previousTopRoute) {
    final view = topRoute.settings.arguments;
    current.value = view is PushView ? view : null;
  }
}

/// Sends the latest view in order, keeping at most one update in flight.
class PushViewReporter {
  PushViewReporter(this._report);

  final Future<void> Function(PushScreenView? screen) _report;
  PushView? _next;
  bool _sending = false;
  bool _supported = true;

  void update(PushView? view) {
    if (!_supported || _next == view) return;
    _next = view;
    if (!_sending) unawaited(_send());
  }

  Future<void> _send() async {
    _sending = true;
    try {
      PushView? view;
      do {
        view = _next;
        try {
          await _report(view == null ? null : _screen(view));
        } on RpcFailure catch (error) {
          if (error.code == -32601) _supported = false;
        } catch (_) {
          // The next connection starts with no view and reports its current one.
        }
      } while (_supported && view != _next);
    } finally {
      _sending = false;
    }
  }
}

PushScreenView _screen(PushView view) => switch (view.kind) {
  'terminal' => PushScreenView.terminal(id: view.id),
  'inbox' => PushScreenView.inbox(id: view.id),
  'decision' => PushScreenView.decision(id: view.id),
  _ => throw ArgumentError.value(view.kind, 'kind', 'Unknown push view'),
};
