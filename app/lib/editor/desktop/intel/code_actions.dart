import 'dart:async';

import 'package:flutter/foundation.dart' show ValueListenable;
import 'package:material_ui/material_ui.dart';

import '../../../l10n/app_localizations.dart';
import '../../../theme/tokens.dart';
import '../../diagnostics.dart';
import '../../intel/document_request.dart';
import '../../intel/edit_applier.dart';
import '../../intel/intel_bridge.dart' as fx;
import '../../intel/intel_document.dart';
import '../../intel/word_range.dart';
import '../../lsp/capabilities.dart';
import '../../lsp/lsp_client.dart';
import '../../lsp/lsp_status_model.dart';
import '../../protocol.dart';

int _rank(fx.CodeAction action) {
  final kind = action.kind ?? '';
  if (action.preferred) return 0;
  if (kind.startsWith('quickfix')) return 1;
  if (kind.startsWith('refactor')) return 2;
  if (kind.startsWith('source')) return 3;
  return 4;
}

List<fx.CodeAction> orderedCodeActions(List<fx.CodeAction> actions) {
  return [
    for (var rank = 0; rank < 5; rank++)
      ...actions.where((action) => _rank(action) == rank),
  ];
}

class CodeActionsController {
  CodeActionsController({
    required this.doc,
    required this.bridge,
    required this.diagnostics,
    required this.applier,
    required this.showMenu,
    required this.onOutcome,
    required LspClient client,
    required CapabilityRegistry caps,
    required LspStatusModel status,
  }) : _lookup = DocumentLspRequest(doc, client, caps, status),
       _execution = DocumentLspRequest(doc, client, caps, status) {
    diagnostics.addListener(caretMoved);
  }

  final IntelDocument doc;
  final fx.IntelBridge bridge;
  final EditorDiagnostics diagnostics;
  final EditApplier applier;
  final ValueChanged<List<fx.CodeAction>> showMenu;
  final ValueChanged<ApplyOutcome> onOutcome;
  final DocumentLspRequest _lookup, _execution;
  final _bulbVisible = ValueNotifier(false);
  ValueListenable<bool> get bulbVisible => _bulbVisible;
  Timer? _waiting;
  bool _disposed = false;
  int _generation = 0;
  EditCancellation? _cancellation;

  void caretMoved() {
    _waiting?.cancel();
    _lookup.cancel();
    _bulbVisible.value = false;
    final line = doc.caret.line;
    if (!doc.editable ||
        !diagnostics
            .forPath(doc.path)
            .any((d) => d.range.start.line <= line && d.range.end.line >= line)) {
      return;
    }
    _waiting = Timer(const Duration(milliseconds: 300), () async {
      final result = await _fetch();
      if (!_disposed) _bulbVisible.value = result?.isNotEmpty ?? false;
    });
  }

  Future<void> openMenu() async {
    _waiting?.cancel();
    final result = await _fetch();
    if (!_disposed && result != null) showMenu(result);
  }

  Future<List<fx.CodeAction>?> _fetch() async {
    final at = doc.caret;
    if (!doc.editable) return null;
    final selection = doc.selection ?? DocRange(at, at);
    final items = diagnostics.forPath(doc.path).where((item) {
      final range = fx.fromFxRange(item.range);
      return comparePositions(range.start, selection.end) <= 0 &&
          comparePositions(range.end, selection.start) >= 0;
    }).toList();
    final result = await _lookup.run(
      LspFeature.codeAction,
      'textDocument/codeAction',
      () => bridge.codeActionParams(
        path: doc.path,
        range: fx.toFxRange(selection),
        diagnostics: items,
        only: const [],
      ),
      (response) => bridge.parseCodeActions(response: response),
    );
    return result == null ? null : orderedCodeActions(result);
  }

  Future<void> execute(fx.CodeAction item) async {
    if (_disposed || !doc.editable || item.disabledReason != null) return;
    final generation = ++_generation;
    var action = item;
    if (item.needsResolve &&
        _execution.supports(LspFeature.codeActionResolve)) {
      final resolved = await _execution.run(
        LspFeature.codeActionResolve,
        'codeAction/resolve',
        () => item.rawJson,
        (response) => bridge.parseCodeAction(response: response),
      );
      if (resolved == null || resolved.disabledReason != null) return;
      action = resolved;
    }
    if (_disposed || generation != _generation) return;
    if (action.editJson case final edit?) {
      _cancellation?.cancel();
      final cancellation = _cancellation = EditCancellation();
      try {
        final outcome = await applier.apply(edit, cancellation: cancellation);
        if (_disposed || generation != _generation) return;
        if (outcome is! EditApplied) {
          onOutcome(outcome);
          return;
        }
      } finally {
        if (_cancellation == cancellation) _cancellation = null;
        cancellation.dispose();
      }
    }
    if (action.command case final command?) {
      await _execution.run(
        LspFeature.executeCommand,
        'workspace/executeCommand',
        () => bridge.executeCommandParams(
          command: command.command,
          argumentsJson: command.argumentsJson,
        ),
        (response) async => response,
      );
    }
  }

  void dispose() {
    _disposed = true;
    _generation++;
    _cancellation?.cancel();
    diagnostics.removeListener(caretMoved);
    _waiting?.cancel();
    _lookup.cancel();
    _execution.cancel();
    _bulbVisible.dispose();
  }
}

class CodeActionsMenu extends StatelessWidget {
  const CodeActionsMenu({
    super.key,
    required this.actions,
    required this.onChoose,
  });
  final List<fx.CodeAction> actions;
  final ValueChanged<fx.CodeAction> onChoose;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 480, maxHeight: 320),
      child: actions.isEmpty
          ? Padding(
              padding: const EdgeInsets.all(KrillSpace.rowX),
              child: Text(l10n.editor_action_empty),
            )
          : SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  for (var i = 0; i < actions.length; i++) ...[
                    if (i > 0 && _rank(actions[i - 1]) != _rank(actions[i]))
                      const Divider(height: 1),
                    TextButton(
                      onPressed: actions[i].disabledReason == null
                          ? () => onChoose(actions[i])
                          : null,
                      child: Text(
                        [
                          actions[i].title,
                          ?actions[i].disabledReason,
                        ].join(' · '),
                        textAlign: TextAlign.start,
                      ),
                    ),
                  ],
                ],
              ),
            ),
    );
  }
}
