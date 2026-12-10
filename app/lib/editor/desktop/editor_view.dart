import 'dart:async';

import 'package:flutter/foundation.dart'
    show ValueListenable, defaultTargetPlatform;
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import '../../l10n/app_localizations.dart';
import '../../theme/tokens.dart';
import '../decorations.dart';
import '../document.dart';
import '../intel/line_decorations.dart';
import '../languages.dart';
import '../syntax.dart';
import 'find_bar.dart';
import 'gutter.dart';
import 'intel/editor_intel_pane.dart';
import 'intel/inlay_painter.dart';
import 'lease_banner.dart';
import 'open_editor.dart';

class EditorView extends StatefulWidget {
  EditorView({
    super.key,
    required this.doc,
    this.gutter,
    this.gaps,
    this.lineBackground,
    this.focusNode,
    this.revealLine,
    this.revealCharacter,
    this.revealTick,
    this.scrollController,
    this.onSave,
    this.onCompareDisk,
    this.onClose,
    this.extra,
    this.decorations,
    GlobalKey<CodeEditorState>? editorKey,
    this.forceReadOnly = false,
  }) : editorKey = editorKey ?? GlobalKey<CodeEditorState>();

  final EditorDocument doc;
  final GutterModel? gutter;
  final CodeLineGaps? gaps;
  final Color? Function(int docLine)? lineBackground;
  final FocusNode? focusNode;
  final int? revealLine, revealCharacter, revealTick;
  final CodeScrollController? scrollController;
  final GlobalKey<CodeEditorState> editorKey;
  final VoidCallback? onSave, onClose, onCompareDisk;
  final List<RangeStyle> Function(int docLine)? extra;
  final IntelDecorations? decorations;
  final bool forceReadOnly;

  @override
  State<EditorView> createState() => _EditorViewState();
}

class _EditorViewState extends State<EditorView> {
  ValueListenable<(int, int)?>? _visible;
  SpanCache? _cache;
  CodeFindController? _find;
  CodeLineEditingController? _configuredController;
  EditorIntelPane? _intelligence;
  late final _ownedFocus = FocusNode(debugLabel: 'Editor');

  EditorDocument get _doc => widget.doc;
  FocusNode get _focus => widget.focusNode ?? _ownedFocus;
  bool get _readOnly => widget.forceReadOnly || _doc.readOnly;

  @override
  void initState() {
    super.initState();
    _doc.addListener(_changed);
    widget.decorations?.addListener(_repaint);
    _configure();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    EditorTabsScope.watchIntelligence(context);
    _afterBuild();
  }

  @override
  void didUpdateWidget(EditorView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.decorations != widget.decorations) {
      oldWidget.decorations?.removeListener(_repaint);
      widget.decorations?.addListener(_repaint);
    }
    if (oldWidget.doc != _doc) {
      oldWidget.doc.removeListener(_changed);
      _doc.addListener(_changed);
      _configure();
    }
    if (oldWidget.doc != _doc ||
        oldWidget.revealLine != widget.revealLine ||
        oldWidget.revealCharacter != widget.revealCharacter ||
        oldWidget.revealTick != widget.revealTick ||
        oldWidget.editorKey != widget.editorKey) {
      _afterBuild();
    }
  }

  void _configure() {
    if (_cache != _doc.spanCache) {
      _cache?.removeListener(_repaint);
      _cache = _doc.spanCache;
      _cache?.addListener(_repaint);
    }
    if (_configuredController != _doc.controller) {
      final previous = _find;
      _configuredController = _doc.controller;
      _find = CodeFindController(_doc.controller);
      if (previous != null) scheduleMicrotask(previous.dispose);
    }
  }

  void _changed() {
    if (!mounted) return;
    final refresh =
        _cache != _doc.spanCache || _configuredController != _doc.controller;
    _configure();
    setState(() {});
    if (refresh) _afterBuild();
  }

  void _afterBuild() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final state = widget.editorKey.currentState;
      if (state == null) return;
      _configureIntelligence();
      if (_visible != state.visibleLinesListenable) {
        _visible?.removeListener(_request);
        _visible = state.visibleLinesListenable..addListener(_request);
      }
      if (widget.revealLine case final line?) {
        final controller = _doc.controller;
        final display = _doc.displayLineOf(
          line.clamp(0, controller.lineCount - 1),
        );
        if (display >= 0) {
          final column = (widget.revealCharacter ?? 0).clamp(
            0,
            controller.codeLines[display].length,
          );
          controller.selection = CodeLineSelection.collapsed(
            index: display,
            offset: column,
          );
          state.reveal(CodeLinePosition(index: display, offset: column));
          _focus.requestFocus();
        }
      }
      _request();
    });
  }

  void _configureIntelligence() {
    final wanted = widget.forceReadOnly || !_doc.isAttached
        ? null
        : EditorTabsScope.maybeOf(context)?.intelligence;
    final previous = _intelligence;
    if (previous?.session == wanted &&
        (previous == null || previous.document == _doc)) {
      return;
    }
    previous?.decorations.removeListener(_repaint);
    previous?.dispose();
    final overlay = Overlay.maybeOf(context);
    setState(() {
      _intelligence = wanted == null || wanted.disposed || overlay == null
          ? null
          : EditorIntelPane(
              session: wanted,
              document: _doc,
              focus: _focus,
              context: context,
              editorKey: widget.editorKey,
              overlay: overlay,
            );
    });
    _intelligence?.decorations.addListener(_repaint);
  }

  void _request() {
    if (_visible?.value case (final first, final last)) {
      _cache?.request(_doc.docLineOf(first), _doc.docLineOf(last));
    }
  }

  void _repaint() => widget.editorKey.currentState?.refreshSpans();

  Widget _withInlayOverlay(Widget editor) {
    final intelligence = _intelligence;
    if (intelligence == null) return editor;
    return Stack(
      fit: StackFit.expand,
      children: [
        editor,
        Positioned.fill(
          child: IgnorePointer(
            child: CustomPaint(
              painter: InlayPainter(
                model: intelligence.inlays,
                geometry: intelligence.geometry,
                direction: Directionality.of(context),
              ),
            ),
          ),
        ),
      ],
    );
  }

  @override
  void dispose() {
    _doc.removeListener(_changed);
    _visible?.removeListener(_request);
    _cache?.removeListener(_repaint);
    widget.decorations?.removeListener(_repaint);
    _intelligence?.decorations.removeListener(_repaint);
    _intelligence?.dispose();
    _find?.dispose();
    _ownedFocus.dispose();
    super.dispose();
  }

  static final _styles = KrillEditorColors.syntax.map(
    (kind, color) => MapEntry(kind, TextStyle(color: color)),
  );

  SingleActivator _platform(SingleActivator key) {
    if (defaultTargetPlatform == TargetPlatform.macOS || !key.meta) return key;
    return SingleActivator(
      key.trigger,
      control: true,
      shift: key.shift,
      alt: key.alt,
      includeRepeats: key.includeRepeats,
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    if (_doc.failure case final failure?) {
      return Center(
        child: Row(
          mainAxisSize: MainAxisSize.min,
          spacing: KrillSpace.rowGap,
          children: [
            const Icon(
              Icons.error_outline,
              size: KrillSizes.icon,
              color: KrillColors.feedbackError,
            ),
            Flexible(
              child: Text(
                failure == OpenFailure.binary
                    ? l10n.editor_binary
                    : l10n.d1_operation_failed,
              ),
            ),
          ],
        ),
      );
    }
    final state = widget.editorKey;
    final decorations = widget.decorations ?? _intelligence?.decorations;
    final commands = <ShortcutActivator, VoidCallback>{
      if (widget.onSave case final save?)
        _platform(EditorShortcuts.save): () {
          if (_readOnly) return;
          if (_doc.controller.isComposing) {
            ScaffoldMessenger.maybeOf(context)?.showSnackBar(
              SnackBar(content: Text(l10n.editor_finish_composing)),
            );
          } else {
            save();
          }
        },
      _platform(EditorShortcuts.close): ?widget.onClose,
      if (_find case final find?)
        _platform(EditorShortcuts.find): find.findMode,
      if (!_readOnly && _find != null)
        _platform(EditorShortcuts.replace): _find!.replaceMode,
      _platform(EditorShortcuts.fold): () => state.currentState?.foldAtCursor(),
      _platform(EditorShortcuts.unfold): () =>
          state.currentState?.unfoldAtCursor(),
    };
    return Column(
      children: [
        if ((_doc.recoveryRemoteText != null ||
                _doc.diskState != DiskState.inSync) &&
            !widget.forceReadOnly)
          ColoredBox(
            color: KrillColors.surfaceRaised,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
              child: Row(
                spacing: KrillSpace.rowGap,
                children: [
                  const Icon(
                    Icons.warning_amber,
                    size: KrillSizes.icon,
                    color: KrillColors.feedbackWarning,
                  ),
                  Expanded(
                    child: Text(
                      _doc.recoveryRemoteText != null
                          ? l10n.editor_recovery_conflict
                          : _doc.diskState == DiskState.deletedOnDisk
                          ? l10n.editor_disk_deleted
                          : l10n.editor_disk_changed,
                    ),
                  ),
                  TextButton(
                    onPressed: widget.onCompareDisk,
                    child: Text(
                      _doc.recoveryRemoteText != null
                          ? l10n.editor_compare_remote
                          : l10n.editor_compare_disk,
                    ),
                  ),
                ],
              ),
            ),
          ),
        if (!widget.forceReadOnly && _doc.readOnlyReason != null)
          LeaseBanner(
            doc: _doc,
            onTakeLease: () async {
              try {
                await _doc.takeLease();
                if (mounted) _focus.requestFocus();
              } catch (_) {
                if (context.mounted) {
                  ScaffoldMessenger.maybeOf(context)?.showSnackBar(
                    SnackBar(content: Text(l10n.d1_operation_failed)),
                  );
                }
              }
            },
          ),
        Expanded(
          child: CallbackShortcuts(
            bindings: commands,
            child: MouseRegion(
              onHover: (event) => _intelligence?.pointerMoved(event.position),
              onExit: (_) => _intelligence?.pointerExited(),
              child: Listener(
                onPointerDown: (event) => _intelligence?.pointerDown(event),
                child: _withInlayOverlay(
                  CodeEditor(
                    key: state,
                    controller: _doc.controller,
                    findController: _find,
                    shortcutsActivatorsBuilder: const _EditorActivators(),
                    focusNode: _focus,
                    toolbarController: _intelligence?.contextMenu,
                    readOnly: _readOnly,
                    autofocus: !widget.forceReadOnly,
                    wordWrap: false,
                    scrollController: widget.scrollController,
                    gaps: widget.gaps,
                    spanBuilder: editorSpanBuilder(
                      doc: _doc,
                      cache: _cache,
                      styles: _styles,
                      extra: decorations == null
                          ? widget.extra
                          : (line) => [
                              ...?widget.extra?.call(line),
                              ...decorations.extraFor(line),
                            ],
                    ),
                    commentFormatter: commentFormatterFor(
                      editorLanguage(_doc.path),
                    ),
                    indicatorBuilder: editorIndicatorBuilder(
                      _doc,
                      widget.gutter,
                      extra: _intelligence?.gutterColumns ?? const [],
                    ),
                    lineBackground: widget.lineBackground == null
                        ? null
                        : (line) =>
                              widget.lineBackground!(_doc.docLineOf(line)),
                    findBuilder: (context, controller, readOnly) =>
                        EditorFindBar(
                          controller: controller,
                          readOnly: readOnly,
                        ),
                    style: CodeEditorStyle(
                      fontSize: KrillType.editor.fontSize,
                      fontFamily: KrillType.editor.fontFamily,
                      fontFamilyFallback: KrillType.editor.fontFamilyFallback,
                      fontWeight: KrillType.editor.fontWeight,
                      fontHeight: KrillType.editor.height,
                      textColor: KrillType.editor.color,
                      backgroundColor: KrillColors.surfaceSheet,
                      composingUnderlineColor:
                          KrillEditorColors.composingUnderline,
                      selectionColor: KrillColors.selectionTerminal,
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

class _EditorActivators extends DefaultCodeShortcutsActivatorsBuilder {
  const _EditorActivators();

  @override
  List<ShortcutActivator>? build(CodeShortcutType type) => switch (type) {
    CodeShortcutType.save ||
    CodeShortcutType.find ||
    CodeShortcutType.replace => null,
    _ => super.build(type),
  };
}
