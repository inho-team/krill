import 'dart:async';

import 'package:flutter/foundation.dart' show ValueListenable;
import 'package:material_ui/material_ui.dart';

import '../../../theme/tokens.dart';
import '../../intel/document_request.dart';
import '../../intel/intel_bridge.dart' as fx;
import '../../intel/intel_document.dart';
import '../../lsp/capabilities.dart';
import '../../lsp/lsp_client.dart';
import '../../lsp/lsp_status_model.dart';

class SignatureState {
  const SignatureState(this.help, this.selected);
  final fx.SignatureHelp help;
  final int selected;
  fx.Signature get signature => help.signatures[selected];
}

class SignatureHelpController {
  SignatureHelpController({
    required this.doc,
    required this.bridge,
    required this.caps,
    required LspClient client,
    required LspStatusModel status,
  }) : _request = DocumentLspRequest(doc, client, caps, status);

  final IntelDocument doc;
  final fx.IntelBridge bridge;
  final CapabilityRegistry caps;
  final DocumentLspRequest _request;
  final _state = ValueNotifier<SignatureState?>(null);
  ValueListenable<SignatureState?> get state => _state;
  int _generation = 0;
  bool _pending = false;

  void onUserInput(String inserted) {
    final lang = doc.lang;
    final cap = lang == null ? null : caps.of(lang);
    final triggers = cap?.signatureTriggers ?? const ['('];
    if (triggers.contains(inserted) ||
        _state.value != null ||
        (_pending &&
            (cap?.signatureRetriggers.contains(inserted) ?? inserted == ','))) {
      triggerManually();
    }
  }

  void caretMoved() {
    if (_state.value != null) triggerManually();
  }

  void triggerManually() {
    _pending = true;
    unawaited(_refresh(++_generation));
  }

  Future<void> _refresh(int generation) async {
    final at = doc.caret;
    final response = await _request.run(
      LspFeature.signatureHelp,
      'textDocument/signatureHelp',
      () => bridge.positionParams(path: doc.path, position: fx.toFxPos(at)),
      (response) => bridge.parseSignatureHelp(response: response),
    );
    if (generation != _generation) return;
    _pending = false;
    if (response == null || response.signatures.isEmpty) {
      _state.value = null;
      return;
    }
    final current = _state.value;
    final count = response.signatures.length;
    final selected = current != null && current.help.signatures.length == count
        ? current.selected
        : response.activeSignature.clamp(0, count - 1);
    _state.value = SignatureState(response, selected);
  }

  bool move(int step, {required bool completionOpen}) {
    final current = _state.value;
    if (completionOpen ||
        current == null ||
        current.help.signatures.length < 2) {
      return false;
    }
    _state.value = SignatureState(
      current.help,
      (current.selected + step) % current.help.signatures.length,
    );
    return true;
  }

  void dismiss() {
    _generation++;
    _pending = false;
    _request.cancel();
    _state.value = null;
  }

  void dispose() {
    dismiss();
    _state.dispose();
  }
}

class SignaturePopup extends StatelessWidget {
  const SignaturePopup({super.key, required this.state});
  final SignatureState state;

  @override
  Widget build(BuildContext context) {
    final signature = state.signature;
    final label = signature.label;
    final at = state.help.activeParameter;
    final parameter = at == null
        ? null
        : signature.parameters.elementAtOrNull(at);
    final start = parameter == null ? 0 : utf16Column(label, parameter.start);
    final end = parameter == null
        ? 0
        : utf16Column(label, parameter.end).clamp(start, label.length);
    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 480, maxHeight: 240),
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(KrillSpace.rowX),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          spacing: KrillSpace.rowGap,
          children: [
            if (state.help.signatures.length > 1)
              Text(
                '${state.selected + 1}/${state.help.signatures.length}',
                style: KrillType.uiMeta,
              ),
            Text.rich(
              TextSpan(
                style: KrillType.editor,
                children: [
                  TextSpan(text: label.substring(0, start)),
                  TextSpan(
                    text: label.substring(start, end),
                    style: const TextStyle(
                      fontWeight: FontWeight.bold,
                      color: KrillColors.accentBase,
                    ),
                  ),
                  TextSpan(text: label.substring(end)),
                ],
              ),
            ),
            if (signature.documentation case final text?)
              Text(text, style: KrillType.uiMeta),
          ],
        ),
      ),
    );
  }
}
