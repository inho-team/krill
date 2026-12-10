import 'package:flutter_rust_bridge/flutter_rust_bridge_for_generated.dart'
    show AnyhowException;

import '../../model/protocol.dart';
import '../../src/rust/api/editor.dart' as fx;
import '../../src/rust/api/editor/lsp.dart' as fx;
import '../../src/rust/frb_generated.dart' show RustLib;
import '../protocol.dart' as doc;

export '../../src/rust/api/editor.dart'
    show
        Change,
        LineSpans,
        Position,
        Range,
        RunTarget,
        RunTemplate,
        SemanticLegend,
        Span;
export '../../src/rust/api/editor/lsp.dart'
    show
        ApplyEditRequest,
        Base,
        Base_Hash,
        Base_Version,
        CallSite,
        CodeAction,
        Command,
        CompletionItem,
        CompletionList,
        Diagnostic,
        DiagnosticCounts,
        EditStep,
        EditStep_Create,
        EditStep_Delete,
        EditStep_Rename,
        EditStep_Text,
        HierarchyItem,
        Hover,
        InlayHint,
        Location,
        ParamRange,
        PathBase,
        PathSummary,
        PrepareRename,
        SemanticTokens,
        Signature,
        SignatureHelp,
        Symbol,
        TextEdit;

abstract interface class IntelBridge {
  String positionParams({required String path, required fx.Position position});
  String completionParams({
    required String path,
    required fx.Position position,
    String? trigger,
  });
  String referencesParams({
    required String path,
    required fx.Position position,
    required bool includeDeclaration,
  });
  String renameParams({
    required String path,
    required fx.Position position,
    required String newName,
  });
  String codeActionParams({
    required String path,
    required fx.Range range,
    required List<fx.Diagnostic> diagnostics,
    required List<String> only,
  });
  String executeCommandParams({
    required String command,
    required String argumentsJson,
  });
  String documentParams({required String path});
  String semanticTokensDeltaParams({
    required String path,
    required String previousResultId,
  });
  String rangeParams({required String path, required fx.Range range});
  String workspaceSymbolParams({required String query});
  String formattingParams({
    required String path,
    required int tabSize,
    required bool insertSpaces,
  });
  String rangeFormattingParams({
    required String path,
    required fx.Range range,
    required int tabSize,
    required bool insertSpaces,
  });
  String hierarchyItemParams({required String itemJson});
  String documentDiagnosticParams({
    required String path,
    String? previousResultId,
  });
  Future<fx.CompletionList> parseCompletion({required String response});
  Future<fx.CompletionItem> parseCompletionItem({required String response});
  Future<fx.Hover?> parseHover({required String response});
  Future<fx.SignatureHelp?> parseSignatureHelp({required String response});
  Future<List<fx.Location>> parseLocations({required String response});
  Future<List<fx.Symbol>> parseSymbols({required String response});
  Future<List<fx.InlayHint>> parseInlayHints({required String response});
  Future<fx.PrepareRename?> parsePrepareRename({required String response});
  Future<List<fx.TextEdit>> parseTextEdits({required String response});
  Future<List<fx.HierarchyItem>> parseHierarchyItems({
    required String response,
  });
  Future<List<fx.CallSite>> parseCalls({
    required String response,
    required bool incoming,
  });
  Future<fx.SemanticTokens?> parseSemanticTokens({
    required String response,
    required List<int> previous,
  });
  Future<String?> parseRename({required String response});
  Future<fx.ApplyEditRequest> parseApplyEditRequest({
    required String paramsJson,
  });
  Future<List<fx.CodeAction>> parseCodeActions({required String response});
  Future<fx.CodeAction> parseCodeAction({required String response});
  Future<List<String>> workspaceEditNeedsBase({required String editJson});
  Future<List<fx.EditStep>> workspaceEditToSteps({
    required String editJson,
    required List<fx.PathBase> bases,
  });
  Future<List<fx.Change>> textEditsToChanges({
    required List<fx.TextEdit> edits,
  });
  fx.SemanticLegend? semanticLegend({
    required String capabilitiesJson,
    required String lang,
  });
  Future<List<fx.LineSpans>> decodeSemantic({
    required fx.SemanticLegend legend,
    required List<int> data,
  });
  Future<List<fx.RunTarget>> runTargets({
    required String lang,
    required String path,
    required String root,
    required String cwd,
    required String text,
    required List<fx.RunTemplate> templates,
  });
  String expandReplacement({
    required String pattern,
    required bool caseSensitive,
    required String matched,
    required String replacement,
  });
  String? langOf({required String path});
  DiagnosticsBackend newDiagnostics();
}

abstract interface class DiagnosticsBackend {
  String? applyPublish({required String paramsJson});
  bool applyPull({required String path, required String response});
  String? resultId({required String path});
  List<fx.Diagnostic> forPath({required String path});
  fx.DiagnosticCounts counts();
  List<fx.PathSummary> summary();
  void shift({required String path, required List<fx.Change> changes});
  void remove({required String path});
  void clear();
  void dispose();
}

class RustIntelBridge implements IntelBridge {
  const RustIntelBridge();
  static bool get available => RustLib.instance.initialized;

  @override
  String positionParams({
    required String path,
    required fx.Position position,
  }) => _guard(() => fx.positionParams(path: path, position: position));

  @override
  String completionParams({
    required String path,
    required fx.Position position,
    String? trigger,
  }) => _guard(
    () => fx.completionParams(path: path, position: position, trigger: trigger),
  );

  @override
  String referencesParams({
    required String path,
    required fx.Position position,
    required bool includeDeclaration,
  }) => _guard(
    () => fx.referencesParams(
      path: path,
      position: position,
      includeDeclaration: includeDeclaration,
    ),
  );

  @override
  String renameParams({
    required String path,
    required fx.Position position,
    required String newName,
  }) => _guard(
    () => fx.renameParams(path: path, position: position, newName: newName),
  );

  @override
  String codeActionParams({
    required String path,
    required fx.Range range,
    required List<fx.Diagnostic> diagnostics,
    required List<String> only,
  }) => _guard(
    () => fx.codeActionParams(
      path: path,
      range: range,
      diagnostics: diagnostics,
      only: only,
    ),
  );

  @override
  String executeCommandParams({
    required String command,
    required String argumentsJson,
  }) => _guard(
    () =>
        fx.executeCommandParams(command: command, argumentsJson: argumentsJson),
  );

  @override
  String documentParams({required String path}) =>
      _guard(() => fx.documentParams(path: path));

  @override
  String semanticTokensDeltaParams({
    required String path,
    required String previousResultId,
  }) => _guard(
    () => fx.semanticTokensDeltaParams(
      path: path,
      previousResultId: previousResultId,
    ),
  );

  @override
  String rangeParams({required String path, required fx.Range range}) =>
      _guard(() => fx.rangeParams(path: path, range: range));

  @override
  String workspaceSymbolParams({required String query}) =>
      _guard(() => fx.workspaceSymbolParams(query: query));

  @override
  String formattingParams({
    required String path,
    required int tabSize,
    required bool insertSpaces,
  }) => _guard(
    () => fx.formattingParams(
      path: path,
      tabSize: tabSize,
      insertSpaces: insertSpaces,
    ),
  );

  @override
  String rangeFormattingParams({
    required String path,
    required fx.Range range,
    required int tabSize,
    required bool insertSpaces,
  }) => _guard(
    () => fx.rangeFormattingParams(
      path: path,
      range: range,
      tabSize: tabSize,
      insertSpaces: insertSpaces,
    ),
  );

  @override
  String hierarchyItemParams({required String itemJson}) =>
      _guard(() => fx.hierarchyItemParams(itemJson: itemJson));

  @override
  String documentDiagnosticParams({
    required String path,
    String? previousResultId,
  }) => _guard(
    () => fx.documentDiagnosticParams(
      path: path,
      previousResultId: previousResultId,
    ),
  );

  @override
  Future<fx.CompletionList> parseCompletion({required String response}) =>
      _guardFuture(() => fx.parseCompletion(response: response));

  @override
  Future<fx.CompletionItem> parseCompletionItem({required String response}) =>
      _guardFuture(() => fx.parseCompletionItem(response: response));

  @override
  Future<fx.Hover?> parseHover({required String response}) =>
      _guardFuture(() => fx.parseHover(response: response));

  @override
  Future<fx.SignatureHelp?> parseSignatureHelp({required String response}) =>
      _guardFuture(() => fx.parseSignatureHelp(response: response));

  @override
  Future<List<fx.Location>> parseLocations({required String response}) =>
      _guardFuture(() => fx.parseLocations(response: response));

  @override
  Future<List<fx.Symbol>> parseSymbols({required String response}) =>
      _guardFuture(() => fx.parseSymbols(response: response));

  @override
  Future<List<fx.InlayHint>> parseInlayHints({required String response}) =>
      _guardFuture(() => fx.parseInlayHints(response: response));

  @override
  Future<fx.PrepareRename?> parsePrepareRename({required String response}) =>
      _guardFuture(() => fx.parsePrepareRename(response: response));

  @override
  Future<List<fx.TextEdit>> parseTextEdits({required String response}) =>
      _guardFuture(() => fx.parseTextEdits(response: response));

  @override
  Future<List<fx.HierarchyItem>> parseHierarchyItems({
    required String response,
  }) => _guardFuture(() => fx.parseHierarchyItems(response: response));

  @override
  Future<List<fx.CallSite>> parseCalls({
    required String response,
    required bool incoming,
  }) =>
      _guardFuture(() => fx.parseCalls(response: response, incoming: incoming));

  @override
  Future<fx.SemanticTokens?> parseSemanticTokens({
    required String response,
    required List<int> previous,
  }) => _guardFuture(
    () => fx.parseSemanticTokens(response: response, previous: previous),
  );

  @override
  Future<String?> parseRename({required String response}) =>
      _guardFuture(() => fx.parseRename(response: response));

  @override
  Future<fx.ApplyEditRequest> parseApplyEditRequest({
    required String paramsJson,
  }) => _guardFuture(() => fx.parseApplyEditRequest(paramsJson: paramsJson));

  @override
  Future<List<fx.CodeAction>> parseCodeActions({required String response}) =>
      _guardFuture(() => fx.parseCodeActions(response: response));

  @override
  Future<fx.CodeAction> parseCodeAction({required String response}) =>
      _guardFuture(() => fx.parseCodeAction(response: response));

  @override
  Future<List<String>> workspaceEditNeedsBase({required String editJson}) =>
      _guardFuture(() => fx.workspaceEditNeedsBase(editJson: editJson));

  @override
  Future<List<fx.EditStep>> workspaceEditToSteps({
    required String editJson,
    required List<fx.PathBase> bases,
  }) => _guardFuture(
    () => fx.workspaceEditToSteps(editJson: editJson, bases: bases),
  );

  @override
  Future<List<fx.Change>> textEditsToChanges({
    required List<fx.TextEdit> edits,
  }) => _guardFuture(() => fx.textEditsToChanges(edits: edits));

  @override
  fx.SemanticLegend? semanticLegend({
    required String capabilitiesJson,
    required String lang,
  }) => _guard(
    () => fx.semanticLegend(capabilitiesJson: capabilitiesJson, lang: lang),
  );

  @override
  Future<List<fx.LineSpans>> decodeSemantic({
    required fx.SemanticLegend legend,
    required List<int> data,
  }) => _guardFuture(() => fx.decodeSemantic(legend: legend, data: data));

  @override
  Future<List<fx.RunTarget>> runTargets({
    required String lang,
    required String path,
    required String root,
    required String cwd,
    required String text,
    required List<fx.RunTemplate> templates,
  }) => _guardFuture(
    () => fx.runTargets(
      lang: lang,
      path: path,
      root: root,
      cwd: cwd,
      text: text,
      templates: templates,
    ),
  );

  @override
  String expandReplacement({
    required String pattern,
    required bool caseSensitive,
    required String matched,
    required String replacement,
  }) => _guard(
    () => fx.expandReplacement(
      pattern: pattern,
      case_: caseSensitive,
      matched: matched,
      replacement: replacement,
    ),
  );

  @override
  String? langOf({required String path}) => _guard(() => fx.langOf(path: path));

  @override
  DiagnosticsBackend newDiagnostics() => _RustDiagnostics(fx.Diagnostics());
}

class _RustDiagnostics implements DiagnosticsBackend {
  _RustDiagnostics(this.store);
  final fx.Diagnostics store;

  @override
  String? applyPublish({required String paramsJson}) =>
      _guard(() => store.applyPublish(paramsJson: paramsJson));

  @override
  bool applyPull({required String path, required String response}) =>
      _guard(() => store.applyPull(path: path, response: response));

  @override
  String? resultId({required String path}) => store.resultId(path: path);

  @override
  List<fx.Diagnostic> forPath({required String path}) =>
      store.forPath(path: path);

  @override
  fx.DiagnosticCounts counts() => store.counts();

  @override
  List<fx.PathSummary> summary() => store.summary();

  @override
  void shift({required String path, required List<fx.Change> changes}) =>
      store.shift(path: path, changes: changes);

  @override
  void remove({required String path}) => store.remove(path: path);

  @override
  void clear() => store.clear();

  @override
  void dispose() => store.dispose();
}

class IntelBridgeError implements Exception {
  const IntelBridgeError(this.domain, this.code, this.message);
  final String domain, code, message;

  static IntelBridgeError? parse(String error) {
    final colon = error.indexOf(':');
    if (colon < 0) return null;
    final domain = error.substring(0, colon);
    final payload = error.substring(colon + 1);
    if (domain == 'json') {
      return IntelBridgeError(domain, 'invalid_json', payload);
    }
    if (domain == 'lang') return IntelBridgeError(domain, payload, '');
    final second = payload.indexOf(':');
    if (second < 0 || (domain != 'lsp' && domain != 'search')) return null;
    return IntelBridgeError(
      domain,
      payload.substring(0, second),
      payload.substring(second + 1),
    );
  }
}

T _guard<T>(T Function() operation) {
  try {
    return operation();
  } on AnyhowException catch (error) {
    throw IntelBridgeError.parse(error.message) ?? error;
  }
}

Future<T> _guardFuture<T>(Future<T> Function() operation) async {
  try {
    return await operation();
  } on AnyhowException catch (error) {
    throw IntelBridgeError.parse(error.message) ?? error;
  }
}

fx.Position toFxPos(doc.Pos p) =>
    fx.Position(line: p.line, character: p.character);
doc.Pos fromFxPos(fx.Position p) => doc.Pos(p.line, p.character);
fx.Range toFxRange(doc.DocRange r) =>
    fx.Range(start: toFxPos(r.start), end: toFxPos(r.end));
doc.DocRange fromFxRange(fx.Range r) =>
    doc.DocRange(fromFxPos(r.start), fromFxPos(r.end));
fx.Change toFxChange(doc.Change c) => fx.Change(
  range: c.range == null ? null : toFxRange(c.range!),
  text: c.text,
);
doc.Change fromFxChange(fx.Change c) => doc.Change(
  range: c.range == null ? null : fromFxRange(c.range!),
  text: c.text,
);

JsonObject editStepToJson(fx.EditStep step) => switch (step) {
  fx.EditStep_Text(:final path, :final base, :final changes) => {
    'kind': 'text',
    'path': path,
    'base': switch (base) {
      fx.Base_Version(:final field0) => {'version': field0},
      fx.Base_Hash(:final field0) => {'hash': field0},
    },
    'changes': [for (final change in changes) fromFxChange(change).toJson()],
  },
  fx.EditStep_Create(:final path, :final overwrite, :final ignoreIfExists) => {
    'kind': 'create',
    'path': path,
    'overwrite': overwrite,
    'ignore_if_exists': ignoreIfExists,
  },
  fx.EditStep_Rename(
    :final from,
    :final to,
    :final overwrite,
    :final ignoreIfExists,
  ) =>
    {
      'kind': 'rename',
      'from': from,
      'to': to,
      'overwrite': overwrite,
      'ignore_if_exists': ignoreIfExists,
    },
  fx.EditStep_Delete(:final path, :final recursive, :final ignoreIfNotExists) =>
    {
      'kind': 'delete',
      'path': path,
      'recursive': recursive,
      'ignore_if_not_exists': ignoreIfNotExists,
    },
};
