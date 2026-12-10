import 'dart:async';

import 'package:flutter/foundation.dart' show defaultTargetPlatform;
import 'package:flutter/gestures.dart' show kPrimaryButton;
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import '../../../theme/tokens.dart';
import '../../../desktop/palette.dart';
import '../../../l10n/app_localizations.dart';
import '../../document.dart';
import '../../editorconfig.dart';
import '../../intel/edit_applier.dart';
import '../../intel/formatting.dart';
import '../../intel/hierarchy.dart';
import '../../intel/intel_bridge.dart' as fx;
import '../../intel/intel_document.dart';
import '../../intel/inlay_hints.dart';
import '../../intel/line_decorations.dart';
import '../../intel/markup_view.dart';
import '../../intel/navigation.dart';
import '../../intel/pull_diagnostics.dart';
import '../../intel/semantic_controller.dart';
import '../../intel/symbols.dart';
import '../../intel/word_range.dart';
import '../../lsp/capabilities.dart';
import '../../lsp/lsp_client.dart' show LspWorkspaceTarget;
import '../../protocol.dart';
import '../gutter.dart';
import '../open_editor.dart';
import '../quick_open.dart';
import '../run_gutter.dart';
import 'code_actions.dart';
import 'completion_controller.dart';
import 'completion_overlay.dart';
import 'context_menu.dart';
import 'desktop_intel_session.dart';
import 'diagnostic_gutter.dart';
import 'edit_preview.dart';
import 'editor_geometry.dart';
import 'editor_shortcuts.dart';
import 'hover_controller.dart';
import 'intel_commands.dart';
import 'locations_view.dart';
import 'popup_layer.dart';
import 'rename.dart';
import 'signature_help.dart';
import 'symbol_picker.dart';

class EditorIntelPane {
  EditorIntelPane({
    required this.session,
    required this.document,
    required this.focus,
    required this.context,
    required GlobalKey<CodeEditorState> editorKey,
    required OverlayState overlay,
  }) : doc = EditorDocumentIntel(document, session.bridge),
       geometry = ReEditorGeometry(editorKey, document) {
    final attachment = session.attach(document, doc);
    detach = attachment.detach;
    decorations = IntelDecorations(
      doc: doc,
      diagnostics: session.diagnostics,
      syntax: KrillEditorColors.syntax.map(
        (kind, color) => MapEntry(kind, TextStyle(color: color)),
      ),
    );
    popups = PopupLayer(overlay: overlay, geometry: geometry, focus: focus);
    contextMenu = IntelSelectionToolbar(
      popups: popups,
      commands: () => commands,
      onOpen: _contextMenuAt,
    );
    applier = EditApplier(
      call: session.call,
      bridge: session.bridge,
      newKey: nextEditKey,
      currentDocument: () => doc,
      openDoc: (path) {
        if (!context.mounted) return null;
        final open = EditorTabsScope.maybeOf(context)?.tabs?.registry
            .openDocument(path);
        return open == null ? null : EditorDocumentIntel(open, session.bridge);
      },
      preview: (request) => showEditPreview(context, request),
    );
    renamePopup = RenamePopup(popups: popups, geometry: geometry, focus: focus);
    rename = RenameFlow(
      doc: doc,
      bridge: session.bridge,
      client: session.client,
      caps: session.caps,
      status: session.status,
      applier: applier,
      prompt: renamePopup.open,
      onMessage: (message) {
        if (!context.mounted) return;
        final l10n = AppLocalizations.of(context);
        session.onMessage?.call(
          message == RenameMessage.cannotRename
              ? l10n.editor_rename_unavailable
              : l10n.editor_rename_no_edits,
          2,
        );
      },
      onOutcome: (outcome, recompute) =>
          reportEditOutcome(outcome, onRecompute: recompute),
    );
    codeActions = CodeActionsController(
      doc: doc,
      bridge: session.bridge,
      client: session.client,
      caps: session.caps,
      status: session.status,
      diagnostics: session.diagnostics,
      applier: applier,
      showMenu: _showCodeActions,
      onOutcome: reportEditOutcome,
    );
    completion = CompletionController(
      client: session.client,
      bridge: session.bridge,
      caps: session.caps,
      status: session.status,
      doc: doc,
    );
    completion.state.addListener(_showCompletion);
    signature = SignatureHelpController(
      doc: doc,
      client: session.client,
      bridge: session.bridge,
      caps: session.caps,
      status: session.status,
    );
    signature.state.addListener(_showSignature);
    formatting = FormattingController(
      doc: doc,
      bridge: session.bridge,
      client: session.client,
      caps: session.caps,
      status: session.status,
    );
    inlays = InlayHintsController(
      doc: doc,
      geometry: geometry,
      bridge: session.bridge,
      client: session.client,
      caps: session.caps,
      status: session.status,
      enabled: session.inlayEnabled.value,
    );
    semantic = SemanticTokensController(
      doc: doc,
      bridge: session.bridge,
      decorations: decorations,
      client: session.client,
      caps: session.caps,
      status: session.status,
    );
    hover = HoverController(
      doc: doc,
      bridge: session.bridge,
      geometry: geometry,
      diagnostics: session.diagnostics,
      client: session.client,
      caps: session.caps,
      status: session.status,
    );
    hover.state.addListener(_showHover);
    navigation = NavigationActions(
      doc: doc,
      client: session.client,
      caps: session.caps,
      status: session.status,
      bridge: session.bridge,
      navigator: DesktopNavigator(context),
      onMessage: (message) {
        if (context.mounted) {
          session.onMessage?.call(
            navigationMessage(AppLocalizations.of(context), message),
            2,
          );
        }
      },
      onLocations: (name, hits) {
        session.locations.setResults(name, hits);
        session.onLocations?.call();
      },
    );
    pullDiagnostics = PullDiagnostics(
      doc: doc,
      bridge: session.bridge,
      diagnostics: session.diagnostics,
      client: session.client,
      caps: session.caps,
      status: session.status,
    );
    hierarchy = HierarchyModel(
      doc: doc,
      client: session.client,
      caps: session.caps,
      status: session.status,
      bridge: session.bridge,
    );
    gutterColumns = [
      if (attachment.run case final run?)
        runGutterColumn(
          run,
          (target) => unawaited(session.onRun?.call(target)),
        ),
      diagnosticGutterColumn(
        session.diagnostics,
        doc,
        popups,
        geometry: geometry,
        reveal: reveal,
      ),
      GutterColumn(
        id: 'code-actions',
        width: 16,
        build: (context, line) => ValueListenableBuilder(
          valueListenable: codeActions.bulbVisible,
          builder: (context, visible, child) {
            if (!visible || doc.caret.line != line) {
              return const SizedBox.shrink();
            }
            return Tooltip(
              message: AppLocalizations.of(context).editor_code_actions,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => unawaited(codeActions.openMenu()),
                child: const Icon(Icons.lightbulb_outline, size: 14),
              ),
            );
          },
        ),
      ),
    ];
    session.registerPane(this);
    if (focus.hasFocus) session.activatePane(this);
    _changes = doc.changes.listen(_edited);
    document.controller.addListener(_selectionChanged);
    _caretRevision = doc.revision;
    _previousCaret = doc.caret;
    focus.addListener(_focusChanged);
    FocusManager.instance.addEarlyKeyEventHandler(_onKey);
  }

  final DesktopIntelSession session;
  final EditorDocument document;
  final IntelDocument doc;
  final FocusNode focus;
  final BuildContext context;
  final ReEditorGeometry geometry;
  late final CompletionController completion;
  late final SignatureHelpController signature;
  late final FormattingController formatting;
  late final InlayHintsController inlays;
  late final SemanticTokensController semantic;
  late final HoverController hover;
  late final NavigationActions navigation;
  late final HierarchyModel hierarchy;
  late final EditApplier applier;
  late final RenamePopup renamePopup;
  late final RenameFlow rename;
  late final CodeActionsController codeActions;
  late final PullDiagnostics pullDiagnostics;
  late final List<GutterColumn> gutterColumns;
  late final IntelDecorations decorations;
  late final PopupLayer popups;
  late final IntelSelectionToolbar contextMenu;
  late final VoidCallback detach;
  late final StreamSubscription<DocChangeBatch> _changes;
  VoidCallback? _closePicker;
  late int _caretRevision;
  late Pos _previousCaret;

  void _edited(DocChangeBatch batch) {
    popups.hide('menu');
    codeActions.caretMoved();
    hover.dismiss();
    if (!focus.hasFocus || !batch.local || batch.changes.length != 1) {
      completion.dismiss();
      signature.dismiss();
      return;
    }
    final change = batch.changes.single;
    final range = change.range;
    if (range != null && comparePositions(range.start, range.end) == 0) {
      completion.onUserInput(change.text);
      signature.onUserInput(change.text);
    } else {
      completion.dismiss();
    }
  }

  void _selectionChanged() {
    final revision = doc.revision;
    final caret = doc.caret;
    if (revision == _caretRevision &&
        comparePositions(caret, _previousCaret) != 0) {
      completion.caretMoved();
      signature.caretMoved();
      codeActions.caretMoved();
    }
    _previousCaret = caret;
    _caretRevision = revision;
  }

  void _showCodeActions(List<fx.CodeAction> actions) {
    final anchor = geometry.caretRect();
    if (anchor == null) return;
    popups.show(
      'menu',
      anchor,
      CodeActionsMenu(
        actions: actions,
        onChoose: (action) {
          popups.hide('menu');
          unawaited(codeActions.execute(action));
        },
      ),
    );
  }

  void _focusChanged() {
    if (focus.hasFocus) {
      session.activatePane(this);
    } else {
      completion.dismiss();
      signature.dismiss();
      hover.dismiss();
    }
  }

  void reveal(Pos at) {
    geometry.reveal(at);
    focus.requestFocus();
  }

  List<IntelCommand> get commands {
    if (!context.mounted || session.disposed) return const [];
    final lang = doc.lang;
    return intelCommands(
      IntelContext(
        l10n: AppLocalizations.of(context),
        editable: doc.editable,
        serverInstalled:
            lang == null ||
            !session.status.notInstalled.containsKey(serverLanguage(lang)),
        supports: _supportsCommand,
        actions: {
          IntelAction.completion: completion.triggerManually,
          IntelAction.signature: signature.triggerManually,
          IntelAction.hover: hover.showAtCaret,
          IntelAction.definition: () =>
              unawaited(navigation.goTo(LspFeature.definition)),
          IntelAction.implementation: () =>
              unawaited(navigation.goTo(LspFeature.implementation)),
          IntelAction.typeDefinition: () =>
              unawaited(navigation.goTo(LspFeature.typeDefinition)),
          IntelAction.references: () => unawaited(navigation.findReferences()),
          IntelAction.rename: () => unawaited(rename.start()),
          IntelAction.codeAction: () => unawaited(codeActions.openMenu()),
          IntelAction.formatting: () => unawaited(format()),
          IntelAction.documentSymbols: () =>
              unawaited(showSymbols(SymbolPickerMode.document)),
          IntelAction.workspaceSymbols: () =>
              unawaited(showSymbols(SymbolPickerMode.workspace)),
          IntelAction.callHierarchy: () => showHierarchy(HierarchyKind.calls),
          IntelAction.typeHierarchy: () => showHierarchy(HierarchyKind.types),
          IntelAction.quickOpen: () => unawaited(showQuickOpen()),
          IntelAction.search: showSearch,
          IntelAction.nextProblem: () => _moveProblem(forward: true),
          IntelAction.previousProblem: () => _moveProblem(forward: false),
        },
      ),
    );
  }

  bool _supportsCommand(LspFeature feature) {
    if (feature == LspFeature.formatting &&
        doc.selection != null &&
        navigation.supports(LspFeature.rangeFormatting)) {
      return true;
    }
    if (feature == LspFeature.workspaceSymbol) {
      final root = session.workspaceRoot?.call();
      if (root == null) return false;
      final targets = workspaceTargets(session.status.servers, root);
      if (targets.isNotEmpty) {
        return targets.whereType<LspWorkspaceTarget>().any(
          (target) => session.caps.supports(target.lang, feature),
        );
      }
    }
    return navigation.supports(feature);
  }

  void _contextMenuAt(Offset point) {
    focus.requestFocus();
    final at = geometry.positionAt(point);
    if (at == null) return;
    final selected = doc.selection;
    if (selected != null &&
        comparePositions(at, selected.start) >= 0 &&
        comparePositions(at, selected.end) <= 0) {
      return;
    }
    final line = document.displayLineOf(at.line);
    if (line >= 0) {
      document.controller.selection = CodeLineSelection.collapsed(
        index: line,
        offset: at.character,
      );
    }
  }

  void _moveProblem({required bool forward}) {
    final at = nextProblemPosition(
      session.diagnostics
          .forPath(doc.path)
          .map((d) => fx.fromFxPos(d.range.start)),
      doc.caret,
      forward: forward,
    );
    if (at != null) reveal(at);
  }

  void showSearch() {
    final selected = document.controller.selectedText;
    session.onSearch?.call(selected.length <= 4096 ? selected : '');
  }

  Future<void> showQuickOpen() async {
    final root = session.workspaceRoot?.call();
    if (root == null || !context.mounted || _closePicker != null) return;
    unawaited(session.quickOpen.open(root));
    final selected = await _pick<QuickOpenChoice>(
      QuickOpen(model: session.quickOpen),
    );
    if (selected == null || !context.mounted) return;
    final line = selected.line;
    await navigation.openPath(
      selected.path,
      at: line == null ? null : Pos(line, selected.column ?? 0),
    );
  }

  Future<void> format() async {
    final options = document.controller.options;
    await formatting.format(
      EditorConfig(useTabs: options.useTabs, indentSize: options.indentSize),
      onStale: () {
        if (context.mounted) {
          session.onMessage?.call(
            AppLocalizations.of(context).editor_format_stale,
            2,
          );
        }
      },
    );
  }

  Future<void> showSymbols(SymbolPickerMode mode) async {
    final root = session.workspaceRoot?.call();
    if (root == null || !context.mounted || _closePicker != null) return;
    final model = SymbolPickerModel(
      mode: mode,
      doc: doc,
      client: session.client,
      bridge: session.bridge,
      caps: session.caps,
      status: session.status,
      spacePath: root,
    );
    try {
      final selected = await _pick<SymbolEntry>(SymbolPicker(model: model));
      if (selected != null && context.mounted) {
        final symbol = selected.symbol;
        await navigation.open(
          fx.Location(
            path: symbol.path ?? doc.path,
            range: symbol.selectionRange,
          ),
        );
      }
    } finally {
      model.dispose();
    }
  }

  Future<T?> _pick<T>(Widget child) async {
    ModalRoute<Object?>? route;
    var closed = false;
    void removeRoute() {
      final current = route;
      if (current != null && current.isActive) {
        current.navigator?.removeRoute(current);
      }
    }

    _closePicker = () {
      closed = true;
      scheduleMicrotask(removeRoute);
    };
    try {
      final selected = await showDesktopPopup<T>(context, (popupContext) {
        route = ModalRoute.of(popupContext);
        if (closed) scheduleMicrotask(removeRoute);
        return child;
      });
      return closed ? null : selected;
    } finally {
      _closePicker = null;
      if (!closed && context.mounted && focus.context != null) {
        focus.requestFocus();
      }
    }
  }

  void reportEditOutcome(ApplyOutcome outcome, {VoidCallback? onRecompute}) {
    if (!context.mounted) return;
    final l10n = AppLocalizations.of(context);
    switch (outcome) {
      case EditConflicts(:final issues):
        unawaited(
          showDialog<void>(
            context: context,
            animationStyle: AnimationStyle.noAnimation,
            builder: (_) =>
                ConflictsDialog(issues: issues, onRecompute: onRecompute),
          ),
        );
      case InvalidEdit(:final code):
        session.onMessage?.call(
          code == 'unsupported_uri'
              ? l10n.editor_edit_unsupported_uri
              : l10n.editor_edit_invalid,
          2,
        );
      case EditApplied() || EditCancelled() || EditBlocked():
        break;
    }
  }

  void showHierarchy(HierarchyKind kind) {
    final feature = kind == HierarchyKind.calls
        ? LspFeature.callHierarchy
        : LspFeature.typeHierarchy;
    if (!navigation.supports(feature)) return;
    unawaited(hierarchy.start(kind));
    session.onHierarchy?.call();
  }

  void openHierarchyItem(fx.HierarchyItem item) => unawaited(
    navigation.open(fx.Location(path: item.path, range: item.selectionRange)),
  );

  bool get _definitionModifier => defaultTargetPlatform == TargetPlatform.macOS
      ? HardwareKeyboard.instance.isMetaPressed
      : HardwareKeyboard.instance.isControlPressed;

  void pointerMoved(Offset global) {
    final at = geometry.positionAt(global);
    final link =
        at != null &&
        _definitionModifier &&
        navigation.supports(LspFeature.definition);
    decorations.setDefinitionLink(link ? wordAt(doc, at) : null);
    if (link) {
      hover.dismiss();
    } else {
      hover.pointerMoved(global);
    }
  }

  void pointerExited() {
    decorations.setDefinitionLink(null);
    hover.pointerExited();
  }

  void pointerDown(PointerDownEvent event) {
    if (!_definitionModifier || event.buttons & kPrimaryButton == 0) return;
    if (geometry.positionAt(event.position) case final at?) {
      unawaited(navigation.goTo(LspFeature.definition, at: at));
    }
  }

  void refreshLsp(String lang, String root, String method) {
    final language = doc.lang;
    if (language == null ||
        serverLanguage(language) != lang ||
        !editorPathWithin(doc.path, root)) {
      return;
    }
    switch (method) {
      case 'workspace/diagnostic/refresh':
        pullDiagnostics.refresh();
      case 'workspace/inlayHint/refresh':
        inlays.refresh();
      case 'workspace/semanticTokens/refresh':
        semantic.refresh();
    }
  }

  void _showHover() {
    final state = hover.state.value;
    final anchor = state == null ? null : geometry.rangeRect(state.range);
    if (state == null || anchor == null) {
      popups.hide('hover');
      return;
    }
    popups.show(
      'hover',
      anchor,
      MouseRegion(
        onEnter: (_) => hover.popupEntered(),
        onExit: (_) => hover.popupExited(),
        child: MarkupView(
          blocks: [
            for (final diagnostic in state.diagnostics)
              DiagnosticMarkup(diagnostic.severity, diagnostic.message),
            ...state.blocks,
          ],
        ),
      ),
    );
  }

  void _showSignature() {
    final state = signature.state.value;
    final anchor = geometry.caretRect();
    if (state == null || anchor == null || !focus.hasFocus) {
      popups.hide('signature');
    } else {
      popups.show('signature', anchor, SignaturePopup(state: state));
    }
  }

  void _showCompletion() {
    final state = completion.state.value;
    final anchor = geometry.caretRect();
    if (state == null || anchor == null || !focus.hasFocus) {
      popups.hide('completion');
      return;
    }
    final onLeft =
        state.documentation != null &&
        anchor.left + 780 > geometry.bounds.right &&
        anchor.left - 360 >= geometry.bounds.left;
    popups.show(
      'completion',
      onLeft ? anchor.translate(-360, 0) : anchor,
      CompletionOverlay(
        state: state,
        docsOnLeft: onLeft,
        onChoose: (index) {
          completion.select(index);
          unawaited(_accept(replace: false));
        },
      ),
    );
  }

  Future<void> _accept({required bool replace}) async {
    try {
      await completion.accept(replace: replace);
    } catch (_) {
      // The document or the edit can become unavailable before acceptance.
    }
  }

  KeyEventResult _onKey(KeyEvent event) {
    if (!_definitionModifier) decorations.setDefinitionLink(null);
    if (!focus.hasPrimaryFocus ||
        event is KeyUpEvent ||
        document.controller.isComposing ||
        session.disposed) {
      return KeyEventResult.ignored;
    }
    final key = event.logicalKey;
    final keyboard = HardwareKeyboard.instance;
    final command = intelCommandForEvent(
      () => commands,
      event,
      keyboard,
      editorFocused: focus.hasPrimaryFocus,
    );
    if (command != null) {
      command.run();
      return KeyEventResult.handled;
    }
    if (key == LogicalKeyboardKey.escape && popups.contains('menu')) {
      popups.hide('menu');
      return KeyEventResult.handled;
    }
    if (completion.state.value == null) {
      if (key == LogicalKeyboardKey.escape && signature.state.value != null) {
        signature.dismiss();
        return KeyEventResult.handled;
      }
      if (key == LogicalKeyboardKey.arrowUp ||
          key == LogicalKeyboardKey.arrowDown) {
        if (signature.move(
          key == LogicalKeyboardKey.arrowUp ? -1 : 1,
          completionOpen: false,
        )) {
          return KeyEventResult.handled;
        }
      }
      return KeyEventResult.ignored;
    }
    if (keyboard.isAltPressed ||
        keyboard.isMetaPressed ||
        keyboard.isControlPressed) {
      return KeyEventResult.ignored;
    }
    switch (key) {
      case LogicalKeyboardKey.arrowUp:
        completion.move(-1);
      case LogicalKeyboardKey.arrowDown:
        completion.move(1);
      case LogicalKeyboardKey.enter:
      case LogicalKeyboardKey.tab:
        unawaited(_accept(replace: key == LogicalKeyboardKey.tab));
      case LogicalKeyboardKey.escape:
        completion.dismiss();
      default:
        return KeyEventResult.ignored;
    }
    return KeyEventResult.handled;
  }

  void dispose() {
    _closePicker?.call();
    session.unregisterPane(this);
    rename.cancel();
    renamePopup.cancel();
    codeActions.dispose();
    navigation.dispose();
    hierarchy.dispose();
    formatting.dispose();
    inlays.dispose();
    semantic.dispose();
    pullDiagnostics.dispose();
    FocusManager.instance.removeEarlyKeyEventHandler(_onKey);
    focus.removeListener(_focusChanged);
    document.controller.removeListener(_selectionChanged);
    unawaited(_changes.cancel());
    completion.state.removeListener(_showCompletion);
    completion.dispose();
    signature.state.removeListener(_showSignature);
    signature.dispose();
    hover.state.removeListener(_showHover);
    hover.dispose();
    popups.dispose();
    decorations.dispose();
    detach();
  }
}
