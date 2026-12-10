import 'dart:async';
import 'dart:convert';

import '../../intel/edit_applier.dart';
import '../../intel/intel_bridge.dart';
import '../../lsp/lsp_events.dart';

class DesktopServerRequests implements ServerRequestHandler {
  DesktopServerRequests({
    required this.bridge,
    required this.applier,
    this.onExpired,
  });

  final IntelBridge bridge;
  final EditApplier? Function() applier;
  final void Function()? onExpired;
  final _pending = <EditCancellation, EditApplier>{};

  @override
  Future<Object?> handle(String method, Object? params) async {
    if (method != 'workspace/applyEdit') return null;
    final current = applier();
    if (current == null) return _failed('cancelled');
    final cancellation = EditCancellation();
    _pending[cancellation] = current;
    var expired = false;
    // The daemon starts its one-minute deadline before publishing the request.
    final deadline = Timer(const Duration(seconds: 55), () {
      if (cancellation.cancelled) return;
      expired = true;
      cancellation.cancel();
      onExpired?.call();
    });
    try {
      final edit = await bridge.parseApplyEditRequest(
        paramsJson: jsonEncode(params),
      );
      if (cancellation.cancelled) {
        return _failed(expired ? 'expired' : 'cancelled');
      }
      final result = await current.apply(
        edit.editJson,
        label: edit.label,
        cancellation: cancellation,
        onApplyStarted: deadline.cancel,
      );
      return switch (result) {
        EditApplied() => {'applied': true},
        EditCancelled() => _failed(expired ? 'expired' : 'cancelled'),
        EditConflicts(:final issues) => _failed(
          'conflict: ${issues.firstOrNull?.path ?? ''}',
        ),
        EditBlocked(:final issues) => _failed(
          'blocked: ${issues.firstOrNull?.path ?? ''}',
        ),
        InvalidEdit(:final code) => _failed('invalid: $code'),
      };
    } on IntelBridgeError catch (error) {
      return _failed('invalid: ${error.code}');
    } catch (_) {
      return _failed('invalid: unknown');
    } finally {
      deadline.cancel();
      _pending.remove(cancellation);
      cancellation.dispose();
    }
  }

  static Map<String, Object> _failed(String reason) => {
    'applied': false,
    'failureReason': reason,
  };

  void cancelPending({EditApplier? owner}) {
    for (final request in _pending.entries.toList()) {
      if (owner == null || identical(request.value, owner)) {
        request.key.cancel();
      }
    }
  }
}
