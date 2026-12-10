import '../editorconfig.dart';
import '../lsp/capabilities.dart';
import '../lsp/lsp_client.dart';
import '../lsp/lsp_status_model.dart';
import 'document_request.dart';
import 'intel_bridge.dart' as fx;
import 'intel_document.dart';

class FormattingController {
  FormattingController({
    required this.doc,
    required this.bridge,
    required LspClient client,
    required CapabilityRegistry caps,
    required LspStatusModel status,
  }) : _request = DocumentLspRequest(doc, client, caps, status);
  final IntelDocument doc;
  final fx.IntelBridge bridge;
  final DocumentLspRequest _request;

  Future<void> format(EditorConfig config, {void Function()? onStale}) async {
    if (!doc.editable) return;
    final selection = doc.selection;
    final range =
        selection != null && _request.supports(LspFeature.rangeFormatting)
        ? selection
        : null;
    final changes = await _request.run(
      range == null ? LspFeature.formatting : LspFeature.rangeFormatting,
      range == null
          ? 'textDocument/formatting'
          : 'textDocument/rangeFormatting',
      () => range == null
          ? bridge.formattingParams(
              path: doc.path,
              tabSize: config.indentSize,
              insertSpaces: !config.useTabs,
            )
          : bridge.rangeFormattingParams(
              path: doc.path,
              range: fx.toFxRange(range),
              tabSize: config.indentSize,
              insertSpaces: !config.useTabs,
            ),
      (response) async {
        final edits = await bridge.parseTextEdits(response: response);
        return bridge.textEditsToChanges(edits: edits);
      },
      onStale: onStale,
    );
    if (changes == null || changes.isEmpty || !doc.editable) return;
    await doc.applyLocalEdits(changes.map(fx.fromFxChange).toList());
  }

  void dispose() => _request.cancel();
}

Future<void> formatDocument(
  IntelDocument doc,
  LspClient client,
  fx.IntelBridge bridge,
  CapabilityRegistry caps,
  EditorConfig config, {
  required LspStatusModel status,
  void Function()? onStale,
}) async {
  final controller = FormattingController(
    doc: doc,
    bridge: bridge,
    client: client,
    caps: caps,
    status: status,
  );
  try {
    await controller.format(config, onStale: onStale);
  } finally {
    controller.dispose();
  }
}
