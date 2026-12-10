part of re_editor;

const double _kDefaultTextSize = 13.0;
const double _kDefaultFontHeight = 1.4;
const double _kDefaultCaretWidth = 2;
const EdgeInsetsGeometry _kDefaultPadding = EdgeInsets.all(5);
const Duration _kCursorBlinkHalfPeriod = Duration(milliseconds: 500);
const Duration _kCursorIdleTimeout = Duration(seconds: 5);

class _CodeEditable extends StatefulWidget {

  final GlobalKey editorKey;
  final String? hint;
  final CodeIndicatorBuilder? indicatorBuilder;
  final CodeScrollbarBuilder? scrollbarBuilder;
  final double? verticalScrollbarWidth;
  final double? horizontalScrollbarHeight;
  final TextStyle textStyle;
  final Color? hintTextColor;
  final Color? backgroundColor;
  final Color selectionColor;
  final Color highlightColor;
  final Color cursorColor;
  final Color? cursorLineColor;
  final Color? chunkIndicatorColor;
  final double cursorWidth;
  final bool showCursorWhenReadOnly;
  final EdgeInsetsGeometry padding;
  final EdgeInsetsGeometry margin;
  final Widget? leadingDivider;
  final Border? border;
  final BorderRadius? borderRadius;
  final Clip clipBehavior;
  final ValueChanged<CodeLineEditingValue>? onChanged;
  final FocusNode focusNode;
  final CodeLineEditingController controller;
  final _CodeInputController inputController;
  final _CodeFloatingCursorController floatingCursorController;
  final Color? composingUnderlineColor;
  final bool readOnly;
  final bool autofocus;
  final bool wordWrap;
  final CodeLineGaps? gaps;
  final Color? Function(int line)? lineBackground;
  final CodeLineSpanBuilder? spanBuilder;
  final ValueChanged<(int, int)?> onVisibleLines;
  final int? maxLengthSingleLineRendering;
  final CodeFindController findController;
  final CodeScrollController scrollController;
  final CodeChunkController chunkController;
  final LayerLink startHandleLayerLink;
  final LayerLink endHandleLayerLink;
  final LayerLink toolbarLayerLink;
  final _SelectionOverlayController selectionOverlayController;

  const _CodeEditable({
    required this.editorKey,
    this.hint,
    this.indicatorBuilder,
    this.scrollbarBuilder,
    this.verticalScrollbarWidth,
    this.horizontalScrollbarHeight,
    required this.textStyle,
    this.hintTextColor,
    this.backgroundColor,
    required this.selectionColor,
    required this.highlightColor,
    required this.cursorColor,
    this.cursorLineColor,
    this.chunkIndicatorColor,
    required this.cursorWidth,
    required this.showCursorWhenReadOnly,
    required this.padding,
    required this.margin,
    required this.leadingDivider,
    this.border,
    this.borderRadius,
    this.clipBehavior = Clip.none,
    this.onChanged,
    required this.focusNode,
    required this.controller,
    required this.inputController,
    required this.floatingCursorController,
    required this.composingUnderlineColor,
    required this.readOnly,
    required this.autofocus,
    required this.wordWrap,
    required this.gaps,
    required this.lineBackground,
    required this.spanBuilder,
    required this.onVisibleLines,
    this.maxLengthSingleLineRendering,
    required this.findController,
    required this.scrollController,
    required this.chunkController,
    required this.startHandleLayerLink,
    required this.endHandleLayerLink,
    required this.toolbarLayerLink,
    required this.selectionOverlayController,
  });

  @override
  State<StatefulWidget> createState() => _CodeEditableState();

}

class _CodeEditableState extends State<_CodeEditable> with AutomaticKeepAliveClientMixin<_CodeEditable>, SingleTickerProviderStateMixin {

  late bool _didAutoFocus;
  late final _CodeCursorBlinkController _cursorController;

  late AnimationController _floatingCursorAnimationController;

  late final _CodeParagraphs _paragraphs;
  late CodeIndicatorValueNotifier _codeIndicatorValueNotifier;

  @override
  bool get wantKeepAlive => widget.focusNode.hasFocus;

  @override
  void initState() {
    super.initState();
    _didAutoFocus = false;

    widget.controller.addListener(_onCodeInputChanged);
    widget.inputController.addListener(_onCodeUserInputChanged);

    _paragraphs = _CodeParagraphs(context, widget.controller);
    _paragraphs.spanBuilder = widget.spanBuilder;

    _codeIndicatorValueNotifier = CodeIndicatorValueNotifier(null);

    _cursorController = _CodeCursorBlinkController();
    _floatingCursorAnimationController = AnimationController(vsync: this);

    widget.floatingCursorController
      ..onVisibilityChanged = _updateCursorState
      ..animationController = _floatingCursorAnimationController;

    widget.focusNode.addListener(_onFocusChanged);
    widget.findController.addListener(_onCodeFindChanged);
    FocusManager.instance.addEarlyKeyEventHandler(_onKeyActivity);
  }

  @override
  void didUpdateWidget(covariant _CodeEditable oldWidget) {
    if (oldWidget.spanBuilder != widget.spanBuilder) {
      _paragraphs.spanBuilder = widget.spanBuilder;
      _paragraphs.clearCache();
      widget.editorKey.render?.markNeedsLayout();
    }
    if (oldWidget.controller != widget.controller) {
      _paragraphs.controller = widget.controller;
      _paragraphs.clearCache();
      oldWidget.controller.removeListener(_onCodeInputChanged);
      widget.controller.addListener(_onCodeInputChanged);
    }
    if (oldWidget.inputController != widget.inputController) {
      oldWidget.inputController.removeListener(_onCodeUserInputChanged);
      widget.inputController.addListener(_onCodeUserInputChanged);
    }
    if (oldWidget.focusNode != widget.focusNode) {
      oldWidget.focusNode.removeListener(_onFocusChanged);
      widget.focusNode.addListener(_onFocusChanged);
    }
    if (oldWidget.focusNode != widget.focusNode ||
        oldWidget.readOnly != widget.readOnly ||
        oldWidget.showCursorWhenReadOnly != widget.showCursorWhenReadOnly) {
      _updateCursorState();
    }
    if (oldWidget.findController != widget.findController) {
      oldWidget.findController.removeListener(_onCodeFindChanged);
      widget.findController.addListener(_onCodeFindChanged);
    }
    super.didUpdateWidget(oldWidget);
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!_didAutoFocus && widget.autofocus) {
      _didAutoFocus = true;
      SchedulerBinding.instance.addPostFrameCallback((_) {
        if (mounted) {
          FocusScope.of(context).autofocus(widget.focusNode);
        }
      });
    }
  }

  @override
  void dispose() {
    FocusManager.instance.removeEarlyKeyEventHandler(_onKeyActivity);
    widget.floatingCursorController.onVisibilityChanged = null;
    widget.controller.removeListener(_onCodeInputChanged);
    widget.inputController.removeListener(_onCodeUserInputChanged);
    _codeIndicatorValueNotifier.dispose();
    _cursorController.dispose();
    _floatingCursorAnimationController.dispose();
    widget.focusNode.removeListener(_onFocusChanged);
    widget.findController.removeListener(_onCodeFindChanged);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final Widget child = _CodeScrollable(
      axisDirection: AxisDirection.down,
      controller: widget.scrollController.verticalScroller,
      viewportBuilder: (context, ViewportOffset vertical) {
        Widget codeField;
        if (widget.wordWrap) {
          codeField = _buildCodeField(vertical, null);
        } else {
          codeField = _CodeScrollable(
            axisDirection: AxisDirection.right,
            controller: widget.scrollController.horizontalScroller,
            viewportBuilder: (context, ViewportOffset horizontal) {
              return _buildCodeField(vertical, horizontal);
            },
            scrollbarBuilder: widget.scrollbarBuilder
          );
        }
        if (widget.controller.value.isInitial) {
          final String? hint = widget.hint;
          if (hint != null && hint.isNotEmpty) {
            codeField = Stack(
              children: [
                codeField,
                IgnorePointer(
                  ignoring: true,
                  child: Padding(
                    padding: widget.padding,
                    child: Text(
                      hint,
                      style: widget.textStyle.copyWith(
                        color: widget.hintTextColor
                      ),
                    ),
                  )
                )
              ],
            );
          }
        }
        final Widget? indicator = widget.indicatorBuilder?.call(
          context,
          widget.controller,
          widget.chunkController,
          _codeIndicatorValueNotifier
        );
        return Container(
          decoration: BoxDecoration(
            border: widget.border,
            color: widget.backgroundColor,
            borderRadius: widget.borderRadius,
          ),
          clipBehavior: widget.clipBehavior,
          margin: widget.margin,
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              if (indicator != null)
                indicator,
              if (widget.leadingDivider != null)
                widget.leadingDivider!,
              Expanded(
                child: RepaintBoundary(
                  child: CompositedTransformTarget(
                    link: widget.toolbarLayerLink,
                    child: _CodeSelectionGestureDetector(
                      controller: widget.controller,
                      inputController: widget.inputController,
                      chunkController: widget.chunkController,
                      selectionOverlayController: widget.selectionOverlayController,
                      behavior: HitTestBehavior.translucent,
                      editorKey: widget.editorKey,
                      child: codeField,
                    ),
                  ),
                ),
              )
            ],
          ),
        );
      },
      scrollbarBuilder: widget.scrollbarBuilder
    );
    return CodeEditorTapRegion(
      onTapOutside: (_) {
        widget.focusNode.unfocus();
      },
      child: NotificationListener(
        onNotification: (notification) {
          if (notification is ScrollStartNotification) {
            widget.selectionOverlayController.hideToolbar();
          }
          return false;
        },
        child: Listener(
          onPointerDown: _onPointerActivity,
          onPointerUp: _onPointerActivity,
          onPointerMove: _onPointerMotion,
          onPointerHover: _onPointerMotion,
          onPointerSignal: _onPointerActivity,
          onPointerPanZoomStart: _onPointerActivity,
          onPointerPanZoomUpdate: _onPointerMotion,
          child: child,
        )
      )
    );
  }

  Widget _buildCodeField(ViewportOffset vertical, ViewportOffset? horizontal) {
    return _CodeField(
      key: widget.editorKey,
      verticalViewport: vertical,
      horizontalViewport: horizontal,
      verticalScrollbarWidth: widget.verticalScrollbarWidth ?? _kScrollbarThickness,
      horizontalScrollbarHeight: widget.horizontalScrollbarHeight ?? _kScrollbarThickness,
      // KRILL(multi-cursor): Send every selection to the field renderer.
      selections: widget.controller.selections,
      highlightSelections: widget.findController.allMatchSelections,
      codes: widget.controller.codeLines,
      textStyle: widget.textStyle,
      hasFocus: widget.focusNode.hasFocus,
      paragraphs: _paragraphs,
      composing: widget.controller.composing,
      composingUnderlineColor: widget.composingUnderlineColor,
      gaps: widget.gaps,
      lineBackground: widget.lineBackground,
      onVisibleLines: widget.onVisibleLines,
      showCursorNotifier: _cursorController,
      floatingCursorNotifier: widget.floatingCursorController,
      onRenderParagraphsChanged: (paragraphs) {
        _codeIndicatorValueNotifier.value = CodeIndicatorValue(
          paragraphs: paragraphs,
          focusedIndex: widget.controller.selection.extentIndex
        );
      },
      selectionColor: widget.selectionColor,
      highlightColor: widget.highlightColor,
      cursorColor: widget.cursorColor,
      cursorLineColor: widget.cursorLineColor,
      chunkIndicatorColor: widget.chunkIndicatorColor,
      cursorWidth: widget.cursorWidth,
      padding: widget.padding,
      readOnly: widget.readOnly,
      // Enable long text rendering when the find is on.
      maxLengthSingleLineRendering: widget.findController.value != null ? null : widget.maxLengthSingleLineRendering,
      startHandleLayerLink: widget.startHandleLayerLink,
      endHandleLayerLink: widget.endHandleLayerLink,
    );
  }

  void _onFocusChanged() {
    if (!mounted) {
      return;
    }
    if (widget.focusNode.hasFocus) widget.controller.bindEditor(widget.editorKey);
    _updateCursorState();
    _updateAutoCompleteState(false);
    updateKeepAlive();
    if (!widget.focusNode.hasFocus) {
      if (kIsAndroid || kIsIOS) {
        widget.controller.cancelSelection();
      }
      widget.selectionOverlayController.hideHandle();
      widget.selectionOverlayController.hideToolbar();
    }
  }

  void _onCodeInputChanged() {
    if (!mounted) {
      return;
    }
    widget.onChanged?.call(widget.controller.value);
    if (widget.controller.codeLines != widget.controller.preValue?.codeLines &&
      widget.controller.preValue != null) {
      widget.selectionOverlayController.hideHandle();
      widget.selectionOverlayController.hideToolbar();
    } else {
      _updateAutoCompleteState(false);
    }
    _updateCursorState();
    setState(() {
    });
  }

  void _onCodeUserInputChanged() {
    if (!mounted) {
      return;
    }
    // Delay 50ms to update the auto-complate prompt words.
    Future.delayed(const Duration(milliseconds: 50), () {
      _updateAutoCompleteState(true);
    });
  }

  void _onCodeFindChanged() {
    if (!mounted) {
      return;
    }
    final CodeFindValue? value = widget.findController.value;
    if (value == null) {
      widget.focusNode.requestFocus();
      return;
    }
    if (widget.focusNode.hasFocus) {
      return;
    }
    final CodeLineSelection? currentMatch = widget.findController.currentMatchSelection;
    if (currentMatch == null) {
      return;
    }
    widget.controller.selection = currentMatch;
    if (currentMatch.isSameLine) {
      widget.controller.makePositionCenterIfInvisible(CodeLinePosition(
        index: currentMatch.start.index,
        offset: (currentMatch.startOffset + currentMatch.endOffset) >> 1
      ));
    } else {
      widget.controller.makePositionCenterIfInvisible(currentMatch.start);
    }
  }

  KeyEventResult _onKeyActivity(KeyEvent event) {
    if (widget.focusNode.hasPrimaryFocus && !event.synthesized) {
      _updateCursorState();
    }
    return KeyEventResult.ignored;
  }

  void _onPointerActivity(PointerEvent event) {
    if (widget.focusNode.hasFocus) _updateCursorState();
  }

  void _onPointerMotion(PointerEvent event) {
    if (widget.focusNode.hasFocus) _updateCursorState(restartBlink: false);
  }

  void _updateCursorState({bool restartBlink = true}) {
    if (widget.focusNode.hasFocus &&
        (!widget.readOnly || widget.showCursorWhenReadOnly) &&
        widget.floatingCursorController.floatingCursorOffset == null) {
      if (restartBlink) {
        _cursorController.startBlink();
      } else {
        _cursorController.extendIdleDeadline();
      }
    } else {
      _cursorController.stopBlink();
    }
  }

  void _updateAutoCompleteState(bool isCodeLineChanged) {
    if (!mounted) {
      return;
    }
    final _CodeAutocompleteState? autocompleteState;
    try {
      autocompleteState = context.findAncestorStateOfType<_CodeAutocompleteState>();
    } catch (e) {
      // Ignore the error when the widget is disposed.
      return;
    }
    if (autocompleteState == null) {
      return;
    }
    if (!isCodeLineChanged) {
      autocompleteState.dismiss();
      return;
    }
    if (widget.controller.isComposing || !widget.controller.selection.isCollapsed) {
      autocompleteState.dismiss();
      return;
    }
    final _CodeFieldRender? render = widget.editorKey.render;
    if (render == null) {
      autocompleteState.dismiss();
      return;
    }
    final Offset? position = render.calculateTextPositionScreenOffset(widget.controller.selection.extent, true);
    if (position == null) {
      autocompleteState.dismiss();
      return;
    }
    autocompleteState.show(
      layerLink: widget.startHandleLayerLink,
      position: position,
      lineHeight: render.lineHeight,
      value: widget.controller.value,
      onAutocomplete: (value) {
        autocompleteState?.dismiss();
        final CodeLineSelection selection = widget.controller.selection;
        widget.controller.replaceSelection(value.word, selection.copyWith(
          baseOffset: selection.baseOffset - value.input.length,
        ));
        widget.controller.selection = selection.copyWith(
          baseOffset: selection.baseOffset + value.selection.baseOffset,
          extentOffset: selection.extentOffset + value.selection.extentOffset,
        );
      }
    );
  }

}

class _CodeCursorBlinkController extends ValueNotifier<bool> {

  Timer? _timer;
  Timer? _showTimer;
  int _idleFromTick = 0;

  _CodeCursorBlinkController() : super(false);

  void startBlink() {
    _cancelTimers();
    _idleFromTick = 0;
    _timer = Timer.periodic(_kCursorBlinkHalfPeriod, _cursorTick);
    if (kIsAndroid || kIsIOS) {
      // Wait selection position to update
      _showTimer = Timer(const Duration(milliseconds: 100), () {
        _showTimer = null;
        value = true;
      });
    } else {
      value = true;
    }
  }

  void extendIdleDeadline() {
    final timer = _timer;
    if (timer == null) {
      startBlink();
    } else {
      // Measure from the next tick to allow the full idle interval after motion.
      _idleFromTick = timer.tick + 1;
    }
  }

  void stopBlink() {
    _cancelTimers();
    value = false;
  }

  void _cancelTimers() {
    _timer?.cancel();
    _timer = null;
    _showTimer?.cancel();
    _showTimer = null;
  }

  void _cursorTick(Timer timer) {
    if (_kCursorBlinkHalfPeriod * (timer.tick - _idleFromTick) >= _kCursorIdleTimeout) {
      _cancelTimers();
      value = true;
      return;
    }
    value = !value;
  }

  @override
  void dispose() {
    _cancelTimers();
    super.dispose();
  }

}
