import 'package:flutter/foundation.dart'
    show defaultTargetPlatform, TargetPlatform;
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../../../l10n/app_localizations.dart';
import '../../lsp/capabilities.dart';

enum IntelAction {
  completion,
  signature,
  hover,
  definition,
  implementation,
  typeDefinition,
  references,
  rename,
  codeAction,
  formatting,
  documentSymbols,
  workspaceSymbols,
  callHierarchy,
  typeHierarchy,
  quickOpen,
  search,
  nextProblem,
  previousProblem,
}

class IntelCommand {
  const IntelCommand({
    required this.id,
    required this.label,
    required this.run,
    this.key,
    this.needs,
    this.needsEditable = false,
    this.hint,
  });
  final String id;
  final String label;
  final SingleActivator? key;
  final LspFeature? needs;
  final bool needsEditable;
  final String? hint;
  final VoidCallback run;
}

class IntelContext {
  const IntelContext({
    required this.l10n,
    required this.actions,
    required this.supports,
    required this.editable,
    required this.serverInstalled,
    this.platform,
  });
  final AppLocalizations l10n;
  final Map<IntelAction, VoidCallback> actions;
  final bool Function(LspFeature) supports;
  final bool editable, serverInstalled;
  final TargetPlatform? platform;
}

List<IntelCommand> intelCommands(IntelContext ctx) {
  final l = ctx.l10n;
  final mac = (ctx.platform ?? defaultTargetPlatform) == TargetPlatform.macOS;
  SingleActivator command(
    LogicalKeyboardKey key, {
    bool shift = false,
    bool alt = false,
  }) => SingleActivator(
    key,
    meta: mac,
    control: !mac,
    shift: shift,
    alt: alt,
    includeRepeats: false,
  );
  String hint(String key, {bool shift = false, bool alt = false}) => mac
      ? '${alt ? '⌥' : ''}${shift ? '⇧' : ''}⌘$key'
      : 'Ctrl+${shift ? 'Shift+' : ''}${alt ? 'Alt+' : ''}$key';
  final entries =
      <(IntelAction, String, SingleActivator, String, LspFeature?, bool)>[
        (
          IntelAction.completion,
          l.editor_cmd_completion,
          command(LogicalKeyboardKey.keyI),
          hint('I'),
          LspFeature.completion,
          true,
        ),
        (
          IntelAction.signature,
          l.editor_cmd_signature,
          command(LogicalKeyboardKey.keyP, alt: true),
          hint('P', alt: true),
          LspFeature.signatureHelp,
          false,
        ),
        (
          IntelAction.hover,
          l.editor_cmd_hover,
          command(LogicalKeyboardKey.keyJ),
          hint('J'),
          LspFeature.hover,
          false,
        ),
        (
          IntelAction.definition,
          l.editor_cmd_definition,
          command(LogicalKeyboardKey.keyB),
          hint('B'),
          LspFeature.definition,
          false,
        ),
        (
          IntelAction.implementation,
          l.editor_cmd_implementation,
          command(LogicalKeyboardKey.keyB, alt: true),
          hint('B', alt: true),
          LspFeature.implementation,
          false,
        ),
        (
          IntelAction.typeDefinition,
          l.editor_cmd_type_definition,
          command(LogicalKeyboardKey.keyB, shift: true),
          hint('B', shift: true),
          LspFeature.typeDefinition,
          false,
        ),
        (
          IntelAction.references,
          l.editor_references,
          const SingleActivator(LogicalKeyboardKey.f7, alt: true),
          mac ? '⌥F7' : 'Alt+F7',
          LspFeature.references,
          false,
        ),
        (
          IntelAction.rename,
          l.editor_cmd_rename,
          const SingleActivator(LogicalKeyboardKey.f6, shift: true),
          mac ? '⇧F6' : 'Shift+F6',
          LspFeature.rename,
          true,
        ),
        (
          IntelAction.codeAction,
          l.editor_code_actions,
          const SingleActivator(LogicalKeyboardKey.enter, alt: true),
          mac ? '⌥Enter' : 'Alt+Enter',
          LspFeature.codeAction,
          true,
        ),
        (
          IntelAction.formatting,
          l.editor_cmd_format,
          command(LogicalKeyboardKey.keyL, alt: true),
          hint('L', alt: true),
          LspFeature.formatting,
          true,
        ),
        (
          IntelAction.documentSymbols,
          l.editor_symbol_document,
          command(LogicalKeyboardKey.keyO, shift: true),
          hint('O', shift: true),
          LspFeature.documentSymbol,
          false,
        ),
        (
          IntelAction.workspaceSymbols,
          l.editor_symbol_workspace,
          command(LogicalKeyboardKey.keyT),
          hint('T'),
          LspFeature.workspaceSymbol,
          false,
        ),
        (
          IntelAction.callHierarchy,
          l.editor_cmd_calls,
          const SingleActivator(
            LogicalKeyboardKey.keyH,
            control: true,
            alt: true,
          ),
          mac ? '⌃⌥H' : 'Ctrl+Alt+H',
          LspFeature.callHierarchy,
          false,
        ),
        (
          IntelAction.typeHierarchy,
          l.editor_cmd_types,
          const SingleActivator(LogicalKeyboardKey.keyH, control: true),
          mac ? '⌃H' : 'Ctrl+H',
          LspFeature.typeHierarchy,
          false,
        ),
        (
          IntelAction.quickOpen,
          l.editor_quick_open,
          command(LogicalKeyboardKey.keyP),
          hint('P'),
          null,
          false,
        ),
        (
          IntelAction.search,
          l.editor_search,
          command(LogicalKeyboardKey.keyF, shift: true),
          hint('F', shift: true),
          null,
          false,
        ),
        (
          IntelAction.nextProblem,
          l.editor_cmd_next_problem,
          const SingleActivator(LogicalKeyboardKey.f2),
          'F2',
          null,
          false,
        ),
        (
          IntelAction.previousProblem,
          l.editor_cmd_prev_problem,
          const SingleActivator(LogicalKeyboardKey.f2, shift: true),
          mac ? '⇧F2' : 'Shift+F2',
          null,
          false,
        ),
      ];
  return [
    for (final (id, label, key, hint, needs, write) in entries)
      if ((!write || ctx.editable) &&
          (ctx.serverInstalled ||
              id == IntelAction.quickOpen ||
              id == IntelAction.search) &&
          (needs == null || ctx.supports(needs)))
        if (ctx.actions[id] case final action?)
          IntelCommand(
            id: id.name,
            label: label,
            key: key,
            run: action,
            needs: needs,
            hint: hint,
            needsEditable: write,
          ),
  ];
}
