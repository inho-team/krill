import 'dart:convert';

import '../../intel/edit_applier.dart';
import '../../intel/intel_bridge.dart';
import '../../lsp/lsp_events.dart';

class DesktopServerRequests implements ServerRequestHandler {
  DesktopServerRequests({required this.bridge, required this.applier});

  final IntelBridge bridge;
  final EditApplier? Function() applier;
  final _pending = <EditCancellation>{};

  @override
  Future<Object?> handle(String method, Object? params) async {
    if (method != 'workspace/applyEdit') return null;
    final current = applier();
    if (current == null) return _failed('cancelled');
    final cancellation = EditCancellation();
    _pending.add(cancellation);
    try {
      final edit = await bridge.parseApplyEditRequest(
        paramsJson: jsonEncode(params),
      );
      if (cancellation.cancelled) return _failed('cancelled');
      final result = await current.apply(
        edit.editJson,
        label: edit.label,
        cancellation: cancellation,
      );
      return switch (result) {
        EditApplied() => {'applied': true},
        EditCancelled() => _failed('cancelled'),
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
      _pending.remove(cancellation);
      cancellation.dispose();
    }
  }

  static Map<String, Object> _failed(String reason) => {
    'applied': false,
    'failureReason': reason,
  };

  void cancelPending() {
    for (final request in _pending.toList()) {
      request.cancel();
    }
  }
}
