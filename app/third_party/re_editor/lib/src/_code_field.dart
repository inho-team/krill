part of re_editor;

class _CodeField extends SingleChildRenderObjectWidget {

  final ViewportOffset verticalViewport;
  final ViewportOffset? horizontalViewport;
  final double verticalScrollbarWidth;
  final double horizontalScrollbarHeight;
  final CodeLines codes;
  // KRILL(multi-cursor): Hold the normalized selections for the render object.
  final CodeLineSelections selections;
  final List<CodeLineSelection>? highlightSelections;
  final TextStyle textStyle;
  final bool hasFocus;
  final _CodeParagraphs paragraphs;
  final TextRange composing;
  final CodeLineGaps? gaps;
  final Color? Function(int line)? lineBackground;
  final ValueChanged<(int, int)?> onVisibleLines;
  final Color? composingUnderlineColor;
  final ValueNotifier<bool> showCursorNotifier;
  final ValueNotifier<_FloatingCursorState> floatingCursorNotifier;
  final ValueChanged<List<CodeLineRenderParagraph>> onRenderParagraphsChanged;
  final Color selectionColor;
  final Color highlightColor;
  final Color cursorColor;
  final Color floatingCursorColor;
  final Color? cursorLineColor;
  final Color? chunkIndicatorColor;
  final double cursorWidth;
  final double floatingCursorWidth;
  final EdgeInsetsGeometry padding;
  final bool readOnly;
  final int? maxLengthSingleLineRendering;
  final LayerLink startHandleLayerLink;
  final LayerLink endHandleLayerLink;

  _CodeField({
    super.key,
    required this.verticalViewport,
    required this.horizontalViewport,
    required this.verticalScrollbarWidth,
    required this.horizontalScrollbarHeight,
    required this.codes,
    // KRILL(multi-cursor): Pass the selection model through widget construction.
    required this.selections,
    required this.highlightSelections,
    required this.textStyle,
    required this.hasFocus,
    required this.paragraphs,
    required this.composing,
    required this.gaps,
    required this.lineBackground,
    required this.onVisibleLines,
    this.composingUnderlineColor,
    required this.showCursorNotifier,
    required this.floatingCursorNotifier,
    required this.onRenderParagraphsChanged,
    required this.selectionColor,
    required this.highlightColor,
    required this.cursorColor,
    floatingCursorColor,
    this.cursorLineColor,
    this.chunkIndicatorColor,
    required this.cursorWidth,
    floatingCursorWidth,
    required this.padding,
    required this.readOnly,
    this.maxLengthSingleLineRendering,
    required this.startHandleLayerLink,
    required this.endHandleLayerLink,
  }): assert(codes.isNotEmpty),
      floatingCursorColor = floatingCursorColor ?? cursorColor,
      floatingCursorWidth = floatingCursorWidth ?? cursorWidth;


  @override
  RenderObject createRenderObject(BuildContext context) => _CodeFieldRender(
    verticalViewport: verticalViewport,
    horizontalViewport: horizontalViewport,
    verticalScrollbarWidth: verticalScrollbarWidth,
    horizontalScrollbarHeight: horizontalScrollbarHeight,
    codes: codes,
    // KRILL(multi-cursor): Initialize painters with the full selection list.
    selections: selections,
    highlightSelections: highlightSelections,
    textStyle: textStyle,
    hasFocus: hasFocus,
    paragraphs: paragraphs,
    composing: composing,
    gaps: gaps,
    lineBackground: lineBackground,
    onVisibleLines: onVisibleLines,
    composingUnderlineColor: composingUnderlineColor,
    showCursorNotifier: showCursorNotifier,
    floatingCursorNotifier: floatingCursorNotifier,
    onRenderParagraphsChanged: onRenderParagraphsChanged,
    selectionColor: selectionColor,
    highlightColor: highlightColor,
    cursorColor: cursorColor,
    floatingCursorColor: floatingCursorColor,
    cursorLineColor: cursorLineColor,
    chunkIndicatorColor: chunkIndicatorColor,
    cursorWidth: cursorWidth,
    floatingCursorWidth: floatingCursorWidth,
    padding: padding,
    readOnly: readOnly,
    maxLengthSingleLineRendering: maxLengthSingleLineRendering,
    startHandleLayerLink: startHandleLayerLink,
    endHandleLayerLink: endHandleLayerLink,
  );

  @override
  void updateRenderObject(BuildContext context, covariant _CodeFieldRender renderObject) {
    renderObject
      ..verticalViewport = verticalViewport
      ..horizontalViewport = horizontalViewport
      ..verticalScrollbarWidth = verticalScrollbarWidth
      ..horizontalScrollbarHeight = horizontalScrollbarHeight
      ..codes = codes
      // KRILL(multi-cursor): Refresh carets and selections together.
      ..selections = selections
      ..highlightSelections = highlightSelections
      ..textStyle = textStyle
      ..hasFocus = hasFocus
      ..paragraphs = paragraphs
      ..composing = composing
      ..gaps = gaps
      ..lineBackground = lineBackground
      ..onVisibleLines = onVisibleLines
      ..composingUnderlineColor = composingUnderlineColor
      ..showCursorNotifier = showCursorNotifier
      ..floatingCursorNotifier = floatingCursorNotifier
      ..onRenderParagraphsChanged = onRenderParagraphsChanged
      ..selectionColor = selectionColor
      ..highlightColor = highlightColor
      ..cursorColor = cursorColor
      ..floatingCursorColor = floatingCursorColor
      ..cursorLineColor = cursorLineColor
      ..chunkIndicatorColor = chunkIndicatorColor
      ..cursorWidth = cursorWidth
      ..floatingCursorWidth = floatingCursorWidth
      ..padding = padding
      ..readOnly = readOnly
      ..maxLengthSingleLineRendering = maxLengthSingleLineRendering
      ..startHandleLayerLink = startHandleLayerLink
      ..endHandleLayerLink = endHandleLayerLink;
  }

}

const Duration positionCenteringDuration = Duration(milliseconds: 300);

class _CodeFieldRender extends RenderBox implements MouseTrackerAnnotation {

  ViewportOffset _verticalViewport;
  ViewportOffset? _horizontalViewport;
  double _verticalScrollbarWidth;
  double _horizontalScrollbarHeight;
  CodeLines _codes;
  // KRILL(multi-cursor): Keep primary geometry alongside the visible range list.
  CodeLineSelections _selections;
  CodeLineSelection _selection;
  TextStyle _textStyle;
  bool _hasFocus;
  _CodeParagraphs _paragraphs;
  TextRange _composing;
  CodeLineGaps? _gaps;
  final _foldedGaps = CodeLineGaps();
  CodeLines? _gapProjectionCodes;
  Map<int, int>? _gapProjectionRows;
  int _gapProjectionDocCount = 0;
  bool _gapProjectionFolded = false;
  Color? Function(int line)? _lineBackground;
  ValueChanged<(int, int)?> onVisibleLines;
  Color? _composingUnderlineColor;
  ValueNotifier<bool> _showCursorNotifier;
  ValueNotifier<_FloatingCursorState> _floatingCursorNotifier;
  ValueChanged<List<CodeLineRenderParagraph>> _onRenderParagraphsChanged;
  EdgeInsetsGeometry _padding;
  bool _readOnly;
  int? _maxLengthSingleLineRendering;
  Color? _chunkIndicatorColor;

  double? _horizontalViewportSize;
  double? _verticalViewportSize;
  MouseCursor _cursor;

  final Paint _paint;
  final List<CodeLineRenderParagraph> _displayParagraphs;
  final List<_CodeChunkIndicator> _chunkIndicators;
  late final _CodeFieldExtraRender _foregroundRender;
  late final _CodeFieldExtraRender _backgroundRender;
  late double _preferredLineHeight;

  _CodeFieldRender({
    required ViewportOffset verticalViewport,
    required ViewportOffset? horizontalViewport,
    required double verticalScrollbarWidth,
    required double horizontalScrollbarHeight,
    required CodeLines codes,
    // KRILL(multi-cursor): Receive the normalized selections in the renderer.
    required CodeLineSelections selections,
    required List<CodeLineSelection>? highlightSelections,
    required TextStyle textStyle,
    required bool hasFocus,
    required _CodeParagraphs paragraphs,
    required TextRange composing,
    required CodeLineGaps? gaps,
    required Color? Function(int line)? lineBackground,
    required this.onVisibleLines,
    Color? composingUnderlineColor,
    required ValueNotifier<bool> showCursorNotifier,
    required ValueNotifier<_FloatingCursorState> floatingCursorNotifier,
    required ValueChanged<List<CodeLineRenderParagraph>> onRenderParagraphsChanged,
    required Color selectionColor,
    required Color highlightColor,
    required Color cursorColor,
    required Color floatingCursorColor,
    Color? cursorLineColor,
    Color? chunkIndicatorColor,
    required double cursorWidth,
    required double floatingCursorWidth,
    required EdgeInsetsGeometry padding,
    required bool readOnly,
    int? maxLengthSingleLineRendering,
    required LayerLink startHandleLayerLink,
    required LayerLink endHandleLayerLink,
  }) : _verticalViewport = verticalViewport,
    _horizontalViewport = horizontalViewport,
    _verticalScrollbarWidth = verticalScrollbarWidth,
    _horizontalScrollbarHeight = horizontalScrollbarHeight,
    _codes = codes,
    // KRILL(multi-cursor): Use the primary selection for IME and line decorations.
    _selections = selections,
    _selection = selections.primary,
    _textStyle = textStyle,
    _hasFocus = hasFocus,
    _paragraphs = paragraphs,
    _composing = composing,
    _gaps = gaps,
    _lineBackground = lineBackground,
    _composingUnderlineColor = composingUnderlineColor,
    _showCursorNotifier = showCursorNotifier,
    _floatingCursorNotifier = floatingCursorNotifier,
    _onRenderParagraphsChanged = onRenderParagraphsChanged,
    _padding = padding,
    _readOnly = readOnly,
    _maxLengthSingleLineRendering = maxLengthSingleLineRendering,
    _chunkIndicatorColor = chunkIndicatorColor,
    _paint = Paint(),
    _displayParagraphs = [],
    _chunkIndicators = [],
    _cursor = SystemMouseCursors.text,
    _startHandleLayerLink = startHandleLayerLink,
    _endHandleLayerLink = endHandleLayerLink {
    _backgroundRender = _CodeFieldExtraRender(
      painters: [
        _CodeCursorLinePainter(cursorLineColor, _selection),
        // KRILL(multi-cursor): Paint the visible portion of the selection list.
        _CodeFieldSelectionPainter(selectionColor, selections.items),
        _CodeFieldHighlightPainter(highlightColor, highlightSelections ?? const [])
      ]
    );
    adoptChild(_backgroundRender);
    _foregroundRender = _CodeFieldExtraRender(
      painters: [
        _CodeFieldCursorPainter(
          // KRILL(multi-cursor): Reuse the existing blink notifier across all carets.
          selections: selections,
          color: cursorColor,
          width: cursorWidth,
          height: 0.0,
          visible: _showCursorNotifier.value
        ),
        _CodeFieldFloatingCursorPainter(
          position: _floatingCursorNotifier.value,
          color: floatingCursorColor,
          width: floatingCursorWidth,
          height: 0.0,
        )
      ]
    );
    adoptChild(_foregroundRender);
    _calculatePreferredLineHeight();
  }

  set verticalViewport(ViewportOffset value) {
    if (_verticalViewport == value) {
      return;
    }
    if (attached) {
      _verticalViewport.removeListener(markNeedsLayout);
    }
    _verticalViewport = value;
    if (attached) {
      markNeedsLayout();
      _verticalViewport.addListener(markNeedsLayout);
    }
  }

  set horizontalViewport(ViewportOffset? value) {
    if (_horizontalViewport == value) {
      return;
    }
    if (attached) {
      _horizontalViewport?.removeListener(markNeedsLayout);
    }
    _horizontalViewport = value;
    if (attached) {
      markNeedsLayout();
      _horizontalViewport?.addListener(markNeedsLayout);
    }
  }

  set verticalScrollbarWidth(double value) {
    if (_verticalScrollbarWidth == value) {
      return;
    }
    _verticalScrollbarWidth = value;
    markNeedsLayout();
  }

  set horizontalScrollbarHeight(double value) {
    if (_horizontalScrollbarHeight == value) {
      return;
    }
    _horizontalScrollbarHeight = value;
    markNeedsLayout();
  }

  set codes(CodeLines value) {
    if (_codes.equals(value)) {
      return;
    }
    _codes = value;
    markNeedsLayout();
  }

  // KRILL(multi-cursor): Update secondary geometry without relaying out the primary.
  set selections(CodeLineSelections value) {
    if (_selections == value) return;
    _selections = value;
    _backgroundRender.find<_CodeFieldSelectionPainter>().selections = value.items;
    _foregroundRender.find<_CodeFieldCursorPainter>().selections = value;
    final primary = value.primary;
    if (_selection != primary) {
      _selection = primary;
      _backgroundRender.find<_CodeCursorLinePainter>().selection = primary;
      markNeedsLayout();
    }
  }

  set highlightSelections(List<CodeLineSelection>? value) {
    _backgroundRender.find<_CodeFieldHighlightPainter>().selections = value ?? const [];
  }

  set textStyle(TextStyle value) {
    if (_textStyle == value) {
      return;
    }
    final RenderComparison comparison = _textStyle.compareTo(value);
    _textStyle = value;
    if (comparison.index >= RenderComparison.layout.index) {
      _calculatePreferredLineHeight();
      markNeedsLayout();
    } else {
      markNeedsPaint();
    }
  }

  TextStyle get textStyle => _textStyle;

  bool get hasFocus => _hasFocus;

  set hasFocus(bool value) {
    if (_hasFocus == value) {
      return;
    }
    _hasFocus = value;
    markNeedsPaint();
  }

  set gaps(CodeLineGaps? value) {
    if (_gaps == value) return;
    if (attached) _gaps?.removeListener(markNeedsLayout);
    _gaps = value;
    if (attached) _gaps?.addListener(markNeedsLayout);
    markNeedsLayout();
  }

  set lineBackground(Color? Function(int line)? value) {
    if (_lineBackground == value) return;
    _lineBackground = value;
    markNeedsPaint();
  }

  set paragraphs(_CodeParagraphs value) {
    if (_paragraphs == value) return;
    _paragraphs = value;
    markNeedsLayout();
  }

  set composing(TextRange value) {
    if (_composing == value) return;
    _composing = value;
    markNeedsPaint();
  }

  set composingUnderlineColor(Color? value) {
    if (_composingUnderlineColor == value) return;
    _composingUnderlineColor = value;
    markNeedsPaint();
  }

  set showCursorNotifier(ValueNotifier<bool> value) {
    if (_showCursorNotifier == value) {
      return;
    }
    if (attached) {
      _showCursorNotifier.removeListener(_onCursorVisibleChanged);
    }
    _showCursorNotifier = value;
    if (attached) {
      _onCursorVisibleChanged();
      _showCursorNotifier.addListener(_onCursorVisibleChanged);
    }
  }

  set floatingCursorNotifier(ValueNotifier<_FloatingCursorState> value) {
    if (_floatingCursorNotifier == value) {
      return;
    }
    if (attached) {
      _floatingCursorNotifier.removeListener(_onFloatingCursorChanged);
    }
    _floatingCursorNotifier = value;
    if (attached) {
      _onFloatingCursorChanged();
      _floatingCursorNotifier.addListener(_onFloatingCursorChanged);
    }
  }

  set onRenderParagraphsChanged(ValueChanged<List<CodeLineRenderParagraph>> value) {
    if (_onRenderParagraphsChanged == value) {
      return;
    }
    _onRenderParagraphsChanged = value;
  }

  set selectionColor(Color value) {
    _backgroundRender.find<_CodeFieldSelectionPainter>().color = value;
  }

  set highlightColor(Color value) {
    _backgroundRender.find<_CodeFieldHighlightPainter>().color = value;
  }

  set cursorColor(Color value) {
    _foregroundRender.find<_CodeFieldCursorPainter>().color = value;
  }

  set floatingCursorColor(Color value) {
    _foregroundRender.find<_CodeFieldFloatingCursorPainter>().color = value;
  }

  set cursorLineColor(Color? value) {
    _backgroundRender.find<_CodeCursorLinePainter>().color = value;
  }

  set chunkIndicatorColor(Color? value) {
    if (_chunkIndicatorColor == value) {
      return;
    }
    _chunkIndicatorColor = value;
    markNeedsPaint();
  }

  set cursorWidth(double value) {
    _foregroundRender.find<_CodeFieldCursorPainter>().width = value;
  }

  set floatingCursorWidth(double value) {
    _foregroundRender.find<_CodeFieldFloatingCursorPainter>().width = value;
  }

  double get cursorWidth {
    return _foregroundRender.find<_CodeFieldCursorPainter>().width;
  }

  double get floatingCursorWidth {
    return _foregroundRender.find<_CodeFieldFloatingCursorPainter>().width;
  }

  double get floatingCursorHeight {
    return _foregroundRender.find<_CodeFieldFloatingCursorPainter>().height;
  }

  ValueNotifier<bool> get showCursorNotifier => _showCursorNotifier;

  /// The [LayerLink] of start selection handle.
  ///
  /// [RenderEditable] is responsible for calculating the [Offset] of this
  /// [LayerLink], which will be used as [CompositedTransformTarget] of start handle.
  LayerLink get startHandleLayerLink => _startHandleLayerLink;
  LayerLink _startHandleLayerLink;
  set startHandleLayerLink(LayerLink value) {
    if (_startHandleLayerLink == value) {
      return;
    }
    _startHandleLayerLink = value;
    markNeedsPaint();
  }

  /// The [LayerLink] of end selection handle.
  ///
  /// [RenderEditable] is responsible for calculating the [Offset] of this
  /// [LayerLink], which will be used as [CompositedTransformTarget] of end handle.
  LayerLink get endHandleLayerLink => _endHandleLayerLink;
  LayerLink _endHandleLayerLink;
  set endHandleLayerLink(LayerLink value) {
    if (_endHandleLayerLink == value) {
      return;
    }
    _endHandleLayerLink = value;
    markNeedsPaint();
  }

  /// Track whether position of the start of the selected text is within the viewport.
  ///
  /// For example, if the text contains "Hello World", and the user selects
  /// "Hello", then scrolls so only "World" is visible, this will become false.
  /// If the user scrolls back so that the "H" is visible again, this will
  /// become true.
  ///
  /// This bool indicates whether the text is scrolled so that the handle is
  /// inside the text field viewport, as opposed to whether it is actually
  /// visible on the screen.
  ValueListenable<bool> get selectionStartInViewport => _selectionStartInViewport;
  final ValueNotifier<bool> _selectionStartInViewport = ValueNotifier<bool>(true);

  /// Track whether position of the end of the selected text is within the viewport.
  ///
  /// For example, if the text contains "Hello World", and the user selects
  /// "World", then scrolls so only "Hello" is visible, this will become
  /// 'false'. If the user scrolls back so that the "d" is visible again, this
  /// will become 'true'.
  ///
  /// This bool indicates whether the text is scrolled so that the handle is
  /// inside the text field viewport, as opposed to whether it is actually
  /// visible on the screen.
  ValueListenable<bool> get selectionEndInViewport => _selectionEndInViewport;
  final ValueNotifier<bool> _selectionEndInViewport = ValueNotifier<bool>(true);

  double get lineHeight => _preferredLineHeight;

  EdgeInsetsGeometry get padding => _padding;

  double get paddingLeft => _padding.resolve(TextDirection.ltr).left;

  double get paddingTop => _padding.resolve(TextDirection.ltr).top;

  double get paddingRight => _padding.resolve(TextDirection.ltr).right;

  double get paddingBottom => _padding.resolve(TextDirection.ltr).bottom;

  set padding(EdgeInsetsGeometry value) {
    if (_padding == value) {
      return;
    }
    double offset = value.resolve(TextDirection.ltr).top - _padding.resolve(TextDirection.ltr).top;
    if (_verticalViewport.pixels > 0) {
      if (_verticalViewport.pixels + offset < 0) {
        _verticalViewport.correctBy(0);
      } else {
        _verticalViewport.correctBy(offset);
      }
    }
    _padding = value;
    markNeedsLayout();
  }

  set readOnly(bool value) {
    if (_readOnly == value) {
      return;
    }
    _readOnly = value;
    markNeedsPaint();
  }

  int? get maxLengthSingleLineRendering => _maxLengthSingleLineRendering;

  set maxLengthSingleLineRendering(int? value) {
    if (_maxLengthSingleLineRendering == value) {
      return;
    }
    _maxLengthSingleLineRendering = value;
    markNeedsLayout();
  }

  List<CodeLineRenderParagraph> get displayParagraphs => _displayParagraphs;

  Offset get paintOffset => Offset(_horizontalViewport?.pixels ?? 0, _verticalViewport.pixels);

  CodeLineRenderParagraph? findDisplayParagraphByLineIndex(int index) {
    for (final CodeLineRenderParagraph paragraph in _displayParagraphs) {
      if (paragraph.index == index) {
        return paragraph;
      }
    }
    return null;
  }

  CodeLineSelection? setPositionAt({
    required Offset position,
  }) {
    final Offset localPosition = globalToLocal(position);
    if (!isValidPointer(localPosition)) {
      return null;
    }
    final CodeLinePosition? result = calculateTextPosition(localPosition);
    if (result == null) {
      return null;
    }
    return CodeLineSelection.fromPosition(
      position: result,
    );
  }

  CodeLineSelection? extendPositionTo({
    required CodeLineSelection oldSelection,
    required Offset position,
    CodeLineSelection? anchor,
    bool allowOverflow = false,
  }) {
    final Offset localPosition = globalToLocal(position);
    if (!allowOverflow && !isValidPointer(localPosition)) {
      return null;
    }
    final CodeLinePosition? result = calculateTextPosition(
      Offset(
        min(size.width, max(0, localPosition.dx)),
        min(size.height - _preferredLineHeight / 2, max(_preferredLineHeight / 2, localPosition.dy))
      )
    );
    if (result == null) {
      return null;
    }
    if (anchor != null) {
      if (result.isBefore(anchor.start)) {
        return CodeLineSelection.fromPosition(
          position: result
        ).copyWith(
          baseIndex: anchor.end.index,
          baseOffset: anchor.end.offset,
          baseAffinity: anchor.end.affinity,
        );
      }
      if (result.isAfter(anchor.end)) {
        return CodeLineSelection.fromPosition(
          position: result
        ).copyWith(
          baseIndex: anchor.start.index,
          baseOffset: anchor.start.offset,
          baseAffinity: anchor.start.affinity,
        );
      }
      return anchor;
    }
    return oldSelection.copyWith(
      extentIndex: result.index,
      extentOffset: result.offset,
      extentAffinity: result.affinity
    );
  }

  CodeLineRange? selectWord({
    required Offset position,
  }) {
    final Offset localPosition = globalToLocal(position);
    if (!isValidPointer(localPosition)) {
      return null;
    }
    return _selectWord(localPosition);
  }

  /// Scrolls vertically without leaving the scrollable range.
  ///
  /// Landing outside it is not harmless: the offset is then out of range, the
  /// physics start a spring simulation to bring it back, and the reader sees a
  /// bounce where the caller merely asked to show a line.
  void _jumpVerticallyTo(double offset) {
    final double? maxOffset = _verticalViewportSize;
    _verticalViewport.jumpTo(maxOffset == null ? max(0, offset) : min(max(0, offset), maxOffset));
  }

  void makePositionVisible(CodeLinePosition position, [int tryCount = 0]) {
    final Offset? offset = calculateTextPositionViewportOffset(position);
    if (offset == null) {
      if (_displayParagraphs.isNotEmpty) {
        // The distance to a line below the viewport is counted from the last
        // displayed line rather than the first: counting from `first` overshot
        // by a whole screen.
        final CodeLineRenderParagraph first = _displayParagraphs.first;
        if (position.index < first.index) {
          _jumpVerticallyTo(first.top + _preferredLineHeight * (position.index - first.index));
        }
        final CodeLineRenderParagraph last = _displayParagraphs.last;
        if (position.index > last.index) {
          _jumpVerticallyTo(last.bottom - size.height + _preferredLineHeight * (position.index - last.index));
        }
      }
      if (tryCount < 10) {
        SchedulerBinding.instance.addPostFrameCallback((timeStamp) {
          // Check whether the viewport is still valid.
          final ViewportOffset viewport = _verticalViewport;
          if (viewport is ScrollPosition && viewport.context.notificationContext == null) {
            return;
          }
          makePositionVisible(position, tryCount + 1);
        });
      }
      return;
    }
    if (offset.dy < 0) {
      _jumpVerticallyTo(_verticalViewport.pixels + offset.dy);
    } else if (offset.dy > size.height - _preferredLineHeight) {
      _jumpVerticallyTo(_verticalViewport.pixels + offset.dy - (size.height - _preferredLineHeight));
    }
    if (_horizontalViewport != null) {
      if (offset.dx < 0) {
        _horizontalViewport!.jumpTo(_horizontalViewport!.pixels + offset.dx);
      } else if (offset.dx > size.width - _preferredLineHeight) {
        _horizontalViewport!.jumpTo(_horizontalViewport!.pixels + offset.dx - (size.width - _preferredLineHeight));
      }
    }
  }

  void makePositionCenterIfInvisible(CodeLinePosition position, {int tryCount = 0, bool animated = false}) {
    void scrollViewport(ViewportOffset viewport, num target) {
      if (animated) {
        viewport.animateTo(target.toDouble(), duration: positionCenteringDuration, curve: Curves.decelerate);
      } else {
        viewport.jumpTo(target.toDouble());
      }
    }

    final Offset? offset = calculateTextPositionViewportOffset(position);
    if (offset == null) {
      if (_displayParagraphs.isNotEmpty) {
        final CodeLineRenderParagraph first = _displayParagraphs.first;
        if (position.index < first.index) {
          final double target = max(0, first.top - _preferredLineHeight * (first.index - position.index) - size.height / 2);
          scrollViewport(_verticalViewport, target);
        }
        final CodeLineRenderParagraph last = _displayParagraphs.last;
        if (position.index > last.index) {
          final double target = min(
            _verticalViewportSize!,
            last.bottom + size.height / 2 + _preferredLineHeight * (position.index - first.index),
          );
          scrollViewport(_verticalViewport, target);
        }
      }
      if (tryCount < 10) {
        SchedulerBinding.instance.addPostFrameCallback((timeStamp) {
          // Check whether the viewport is still valid.
          final ViewportOffset viewport = _verticalViewport;
          if (viewport is ScrollPosition && viewport.context.notificationContext == null) {
            return;
          }
          makePositionCenterIfInvisible(position, tryCount: tryCount + 1);
        });
      }
      return;
    }
    if (offset.dy < paddingTop) {
      final double target = max(0, _verticalViewport.pixels + offset.dy - size.height / 2);
      scrollViewport(_verticalViewport, target);
    } else if (offset.dy > size.height - _preferredLineHeight - paddingBottom) {
      final double target = min(
        _verticalViewportSize!,
        _verticalViewport.pixels + offset.dy + _preferredLineHeight - size.height / 2,
      );
      scrollViewport(_verticalViewport, target);
    }

    if (_horizontalViewport != null) {
      if (offset.dx < 0) {
        final target = max(0, _horizontalViewport!.pixels + offset.dx - size.width / 2);
        scrollViewport(_horizontalViewport!, target);
      } else if (offset.dx > size.width - _preferredLineHeight) {
        final target = min(
          _horizontalViewportSize!,
          _horizontalViewport!.pixels + offset.dx + _preferredLineHeight - size.width / 2,
        );
        scrollViewport(_horizontalViewport!, target);
      }
    }
  }

  // KRILL(multi-cursor): Let pending text and syntax reach the render object together.
  void forceRepaint({bool clearCache = true}) {
    if (!clearCache && !_codes.equals(_paragraphs.controller.codeLines)) {
      markNeedsLayout();
      return;
    }
    if (clearCache) _paragraphs.clearCache();
    _displayParagraphs.clear();
    _updateDisplayRenderParagraphs();
    markNeedsPaint();
  }

  void autoScrollWhenDragging(Offset dragPosition) {
    final Offset offset = globalToLocal(dragPosition);
    final double unit = _preferredLineHeight;
    if (_verticalViewportSize != null) {
      if (offset.dy < unit) {
        _alignTopEdge(
          offset: _verticalViewport.pixels - unit
        );
      } else if (offset.dy > size.height - unit) {
        _alignBottomEdge(
          offset: _verticalViewport.pixels + unit
        );
      }
    }
    if (_horizontalViewport != null && _horizontalViewportSize != null) {
      if (offset.dx < unit) {
        _horizontalViewport!.jumpTo(max(0, _horizontalViewport!.pixels - unit));
      } else if (offset.dx > size.width - unit) {
        _horizontalViewport!.jumpTo(min(_horizontalViewport!.pixels + unit, _horizontalViewportSize!));
      }
    }
  }

  void autoScrollWhenDraggingFloatingCursor(Offset offset) {
    final double unit = _preferredLineHeight;
    if (_verticalViewportSize != null) {
      if (offset.dy == paintBounds.top + paddingTop) {
        _alignTopEdge(
          offset: _verticalViewport.pixels - unit
        );
      } else if (offset.dy == paintBounds.bottom - paddingBottom - floatingCursorHeight) {
        _alignBottomEdge(
          offset: _verticalViewport.pixels + unit
        );
      }
    }
    if (_horizontalViewport != null && _horizontalViewportSize != null) {
      if (offset.dx < unit) {
        _horizontalViewport!.jumpTo(max(0, _horizontalViewport!.pixels - unit));
      } else if (offset.dx > size.width - unit) {
        _horizontalViewport!.jumpTo(min(_horizontalViewport!.pixels + unit, _horizontalViewportSize!));
      }
    }
  }

  int chunkIndicatorHitIndex(Offset position) {
    final Offset localPosition = globalToLocal(position);
    if (!isValidPointer(localPosition)) {
      return -1;
    }
    final int index = _chunkIndicators.indexWhere((chunk) => chunk.canExpand && chunk.region.contains(localPosition));
    if (index < 0) {
      return -1;
    }
    return _chunkIndicators[index].index;
  }

  CodeLinePosition? getUpPosition(CodeLinePosition position) {
    final CodeLineRenderParagraph? paragraph = findDisplayParagraphByLineIndex(position.index);
    if (paragraph == null) {
      return null;
    }
    final Offset? offset = paragraph.getOffset(position.textPosition);
    if (offset == null) {
      return null;
    }
    if (offset.dy > 0) {
      return paragraph.getPosition(offset - Offset(0, paragraph.preferredLineHeight));
    }
    // The up position is not in this code line
    IParagraph? upParagraph = findDisplayParagraphByLineIndex(position.index - 1)?.paragraph;
    if (upParagraph == null) {
      if (position.index > 0) {
        upParagraph = _buildParagraph(position.index - 1);
      } else {
        return null;
      }
    }
    return CodeLinePosition.from(
      index: position.index - 1,
      position: upParagraph.getPosition(Offset(offset.dx, upParagraph.height - upParagraph.preferredLineHeight))
    );
  }

  CodeLinePosition? getDownPosition(CodeLinePosition position) {
    final CodeLineRenderParagraph? paragraph = findDisplayParagraphByLineIndex(position.index);
    if (paragraph == null) {
      return null;
    }
    final Offset? offset = paragraph.getOffset(position.textPosition);
    if (offset == null) {
      return null;
    }
    if (offset.dy < paragraph.height - paragraph.preferredLineHeight) {
      return paragraph.getPosition(offset + Offset(0, paragraph.preferredLineHeight));
    }
    // The up position is not in this code line
    IParagraph? downParagraph = findDisplayParagraphByLineIndex(position.index + 1)?.paragraph;
    if (downParagraph == null) {
      if (position.index < _codes.length - 1) {
        downParagraph = _buildParagraph(position.index + 1);
      } else {
        return null;
      }
    }
    return CodeLinePosition.from(
      index: position.index + 1,
      position: downParagraph.getPosition(Offset(offset.dx, 0))
    );
  }

  @override
  MouseCursor get cursor => _cursor;

  @override
  PointerEnterEventListener? get onEnter => null;

  @override
  PointerExitEventListener? get onExit => null;

  @override
  bool get validForMouseTracker => true;

  @override
  bool hitTest(BoxHitTestResult result, { required Offset position }) {
    bool hitTarget = false;
    if (size.contains(position)) {
      result.add(BoxHitTestEntry(this, position));
      final CodeLineRenderParagraph? paragraph = _findDisplayRenderParagraph(position + paintOffset);
      final InlineSpan? span = paragraph?.getSpanForPosition(position - paragraph.offset + paintOffset);
      if (span is MouseTrackerAnnotationTextSpan) {
        result.add(HitTestEntry(_MouseTrackerAnnotationTextSpan(
          id: paragraph!.index,
          rects: paragraph.getRangeRects(paragraph.getRangeForSpan(span)).map((rect) {
            return Rect.fromPoints(localToGlobal(rect.topLeft + paragraph.offset - paintOffset), localToGlobal(rect.bottomRight + paragraph.offset - paintOffset));
          }).toList(),
          span: span,
        )));
      } else if (span is HitTestTarget) {
        result.add(HitTestEntry(span as HitTestTarget));
      }
      if (_chunkIndicators.where((chunk) => chunk.canExpand && chunk.region.contains(position)).isNotEmpty) {
        _cursor = SystemMouseCursors.click;
      } else if (span is TextSpan && span.mouseCursor != MouseCursor.defer) {
        _cursor = span.mouseCursor;
      } else {
        _cursor = SystemMouseCursors.text;
      }
      hitTarget = true;
    }
    return hitTarget;
  }

  @override
  bool hitTestSelf(Offset position) => true;

  @override
  void attach(covariant PipelineOwner owner) {
    super.attach(owner);
    _foregroundRender.attach(owner);
    _backgroundRender.attach(owner);
    _verticalViewport.addListener(markNeedsLayout);
    _gaps?.addListener(markNeedsLayout);
    _horizontalViewport?.addListener(markNeedsPaint);
    _showCursorNotifier.addListener(_onCursorVisibleChanged);
    _floatingCursorNotifier.addListener(_onFloatingCursorChanged);
  }

  @override
  void detach() {
    _verticalViewport.removeListener(markNeedsLayout);
    _gaps?.removeListener(markNeedsLayout);
    _horizontalViewport?.removeListener(markNeedsPaint);
    _showCursorNotifier.removeListener(_onCursorVisibleChanged);
    _floatingCursorNotifier.removeListener(_onFloatingCursorChanged);
    super.detach();
    _foregroundRender.detach();
    _backgroundRender.detach();
  }

  @override
  void redepthChildren() {
    redepthChild(_foregroundRender);
    redepthChild(_backgroundRender);
    super.redepthChildren();
  }

  @override
  void visitChildren(RenderObjectVisitor visitor) {
    visitor(_foregroundRender);
    visitor(_backgroundRender);
    super.visitChildren(visitor);
  }

  @override
  void markNeedsPaint() {
    super.markNeedsPaint();
    _chunkIndicators.clear();
    _backgroundRender.markNeedsPaint();
    _foregroundRender.markNeedsPaint();
  }

  @override
  void performLayout() {
    assert(constraints.maxWidth > 0 && constraints.maxWidth != double.infinity,
      '_CodeField should have an explicit width.');
    assert(constraints.maxHeight > 0 && constraints.maxHeight != double.infinity,
      '_CodeField should have an explicit height.');
    size = Size(constraints.maxWidth, constraints.maxHeight);
    _foregroundRender.layout(constraints);
    _backgroundRender.layout(constraints);
    if (_horizontalViewport != null) {
      _horizontalViewport!.applyViewportDimension(size.width);
    }
    _verticalViewport.applyViewportDimension(size.height);
    _updateDisplayRenderParagraphs();
  }

  @override
  void paint(PaintingContext context, Offset offset) {
    _paintLineBackgrounds(context.canvas, offset);
    context.paintChild(_backgroundRender, offset);

    final Canvas canvas = context.canvas;
    canvas.save();
    canvas.clipRect(Rect.fromLTWH(offset.dx, offset.dy, size.width, size.height));
    _drawText(canvas, offset);
    canvas.restore();

    _updateSelectionExtentsVisibility(offset);

    context.paintChild(_foregroundRender, offset);

    final Offset? startHandlePosition = calculateTextPositionViewportOffset(_selection.start);
    if (startHandlePosition != null) {
      _drawHandleLayer(context, _startHandleLayerLink, startHandlePosition, offset + Offset(0, _preferredLineHeight));
    }
    final Offset? endHandlePosition = calculateTextPositionViewportOffset(_selection.end);
    if (endHandlePosition != null) {
      _drawHandleLayer(context, _endHandleLayerLink, endHandlePosition, offset + Offset(0, _preferredLineHeight));
    }
  }

  @override
  void dispose() {
    _foregroundRender.dispose();
    _backgroundRender.dispose();
    _foldedGaps.dispose();
    super.dispose();
  }

  int _gapDocLine(int index) {
    if (!_gapProjectionFolded) return index;
    return index == _codes.length
        ? _gapProjectionDocCount
        : _codes.index2lineIndex(index);
  }

  CodeLineGaps? get _displayGaps {
    final gaps = _gaps;
    if (gaps == null) return null;
    final rows = gaps.rowsBefore;
    if (!identical(_gapProjectionCodes, _codes) ||
        !identical(_gapProjectionRows, rows)) {
      _gapProjectionCodes = _codes;
      _gapProjectionRows = rows;
      _gapProjectionDocCount = _codes.lineCount;
      _gapProjectionFolded = _codes.length != _gapProjectionDocCount;
      if (!_gapProjectionFolded) return gaps;
      final shown = <int, int>{};
      for (final entry in rows.entries) {
        final line = entry.key;
        if (line > _gapProjectionDocCount) break;
        final index = line == _gapProjectionDocCount
            ? _codes.length
            : _codes.lineIndex2Index(line).index;
        if (_gapDocLine(index) == line) shown[index] = entry.value;
      }
      _foldedGaps.rowsBefore = shown;
    }
    return _gapProjectionFolded ? _foldedGaps : gaps;
  }

  CodeLinePosition? calculateTextPosition(Offset localPosition) {
    final Offset offset = localPosition + paintOffset;
    if (_displayGaps case final gaps?) {
      final row = (offset.dy - paddingTop) / _preferredLineHeight;
      final line = _firstLineAtRow(row.floor(), gaps);
      final rows = gaps.rowsBefore[line] ?? 0;
      final textRow = line + gaps._through(line);
      if (row < textRow && rows > 0) {
        if (line > 0 && (line == _codes.length || row < textRow - rows / 2)) {
          return CodeLinePosition(index: line - 1, offset: _codes[line - 1].length);
        }
        return CodeLinePosition(index: line, offset: 0);
      }
      if (line == _codes.length) {
        return CodeLinePosition(index: line - 1, offset: _codes.last.length);
      }
    }
    final CodeLineRenderParagraph? target = _findDisplayRenderParagraph(offset, true);
    if (target == null) {
      return null;
    }
    return target.getPosition(offset - target.offset);
  }

  Offset? calculateTextPositionViewportOffset(CodeLinePosition position) {
    final CodeLineRenderParagraph? paragraph = findDisplayParagraphByLineIndex(position.index);
    if (paragraph == null) {
      return null;
    }
    final Offset? offset = paragraph.getOffset(position);
    if (offset == null) {
      return null;
    }
    return offset + paragraph.offset - paintOffset;
  }

  Offset? calculateTextPositionScreenOffset(CodeLinePosition position, bool rightBottom) {
    final Offset? offset = calculateTextPositionViewportOffset(position);
    if (offset != null) {
      return localToGlobal(rightBottom ? offset + Offset(0, _preferredLineHeight) : offset);
    }
    return null;
  }

  void reveal(CodeLinePosition position) {
    final row = position.index + (_displayGaps?._through(position.index) ?? 0);
    _jumpVerticallyTo(max(0, row * _preferredLineHeight - size.height / 2));
    makePositionVisible(position);
  }

  int _firstLineAtRow(int row, CodeLineGaps gaps) {
    var low = 0;
    var high = _codes.length;
    while (low < high) {
      final mid = (low + high) ~/ 2;
      if (mid + gaps._through(mid) < row) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    return low;
  }

  void _layoutWithGaps(CodeLineGaps gaps) {
    final count = _codes.length;
    final total = (count + gaps._through(count)) * _preferredLineHeight +
        paddingTop + paddingBottom;
    _verticalViewportSize = max(0, total - size.height);
    if (_verticalViewport.pixels > _verticalViewportSize!) {
      _verticalViewport.correctBy(_verticalViewportSize! - _verticalViewport.pixels);
    }
    _verticalViewport.applyContentDimensions(0, _verticalViewportSize!);
    final top = _verticalViewport.pixels;
    final first = _firstLineAtRow(((top - paddingTop) / _preferredLineHeight).floor(), gaps);
    final bottom = top + size.height;
    _displayParagraphs.clear();
    var maxWidth = 0.0;
    for (var line = first; line < count; line++) {
      final y = paddingTop + (line + gaps._through(line)) * _preferredLineHeight;
      if (y >= bottom) break;
      final paragraph = _buildParagraph(line, double.infinity);
      _displayParagraphs.add(CodeLineRenderParagraph(
        index: line,
        paragraph: paragraph,
        offset: Offset(paddingLeft, y),
        chunkParent: _codes[line].chunkParent,
        chunkLongText: paragraph.trucated,
      ));
      // KRILL(multi-cursor): Lines with gaps only need widths for horizontal scrolling.
      if (_horizontalViewport != null) maxWidth = max(maxWidth, paragraph.width);
    }
    if (_horizontalViewport case final horizontal?) {
      _horizontalViewportSize = max(0, maxWidth + _padding.horizontal - size.width);
      horizontal.applyContentDimensions(0, _horizontalViewportSize!);
    }
    _reportVisibleParagraphs();
  }

  /// Bounds the number of layout cycles, the way `RenderViewport` does with
  /// `_maxLayoutCycles`.
  static const int _kMaxLayoutCycles = 10;

  /// [cycle] counts how many times this layout has already restarted itself.
  ///
  /// Laying out may correct the scroll offset, and a corrected offset asks for
  /// another layout. That recursion had no limit and did not always converge:
  /// `applyContentDimensions` below starts a ballistic activity when the offset
  /// is out of range, the activity moves the offset again, and the next cycle
  /// sees the same mismatch. The application froze hard — the stack was
  /// thousands of frames of this method.
  ///
  /// The estimate that drives it cannot be exact in principle: the height of
  /// the lines outside the viewport is guessed as one grid line each, while a
  /// wrapped line takes more. So the loop needs a bound rather than a better
  /// guess. Stopping early costs at most one imprecise frame: the next layout
  /// starts from the corrected offset and settles.
  void _updateDisplayRenderParagraphs([int cycle = 0]) {
    if (cycle > _kMaxLayoutCycles) {
      return;
    }
    if (_displayGaps case final gaps?) {
      _layoutWithGaps(gaps);
      return;
    }
    final double effectiveWidth;
    if (_horizontalViewport == null) {
      effectiveWidth = constraints.maxWidth - _padding.horizontal;
    } else {
      effectiveWidth = double.infinity;
    }
    final double target = _verticalViewport.pixels;
    if (_displayParagraphs.isEmpty) {
      // Move the scroll offset to zero
      final int startIndex;
      if (target <= paddingTop) {
        startIndex = 0;
      } else {
        startIndex = min(((target - paddingTop) / _preferredLineHeight).ceil(), _codes.length - 1);
      }
      _displayParagraphs.addAll(_buildDisplayRenderParagraphs(startIndex, effectiveWidth));
    } else {
      if (_codes.length <= _displayParagraphs.first.index) {
        _displayParagraphs.clear();
        _updateDisplayRenderParagraphs(cycle + 1);
        return;
      }
      if (target < _displayParagraphs.first.top) {
        int startIndex = 0;
        double delta = 0;
        double offset = _displayParagraphs.first.top;
        for (int i = _displayParagraphs.first.index - 1; i >= 0; i--) {
          final IParagraph paragraph = _buildParagraph(i, effectiveWidth);
          delta += paragraph.height - _preferredLineHeight;
          offset -= paragraph.height;
          if (target >= offset) {
            startIndex = i;
            break;
          }
        }
        _verticalViewport.correctBy(delta);
        _displayParagraphs.clear();
        _displayParagraphs.addAll(_buildDisplayRenderParagraphs(startIndex, effectiveWidth));
      } else if (target > _displayParagraphs.last.bottom) {
        final int startIndex;
        if (target <= paddingTop) {
          startIndex = 0;
        } else {
          startIndex = (target / _preferredLineHeight).floor();
        }
        _displayParagraphs.clear();
        _displayParagraphs.addAll(_buildDisplayRenderParagraphs(startIndex, effectiveWidth));
      } else {
        int startIndex = -1;
        double delta = 0;
        for (final CodeLineRenderParagraph paragraph in _displayParagraphs) {
          if (target <= paragraph.bottom) {
            startIndex = paragraph.index;
            break;
          }
          delta += paragraph.paragraph.height - _preferredLineHeight;
        }
        assert(startIndex >= 0);
        _verticalViewport.correctBy(-delta);
        _displayParagraphs.clear();
        _displayParagraphs.addAll(_buildDisplayRenderParagraphs(startIndex, effectiveWidth));
      }
    }
    // The codes length maybe changed, this will make the displayParagraphs empty.
    if (_displayParagraphs.isEmpty) {
      _updateDisplayRenderParagraphs(cycle + 1);
      return;
    }
    final double totalHeight = _displayParagraphs.last.bottom + (_codes.length - (_displayParagraphs.last.index + 1)) * _preferredLineHeight + paddingBottom;
    _verticalViewportSize = max(0, totalHeight - size.height);
    if (_verticalViewport.pixels > _verticalViewportSize!) {
      _verticalViewport.correctBy(_verticalViewportSize! - _verticalViewport.pixels);
    }
    _verticalViewport.applyContentDimensions(0, _verticalViewportSize!);
    if (_horizontalViewport != null) {
      final double maxWidth = _displayParagraphs.map((e) => e.width).reduce(max);
      _horizontalViewportSize = max(0, maxWidth + _padding.horizontal - size.width);
      _horizontalViewport!.applyContentDimensions(0, _horizontalViewportSize!);
    }
    // applyContentDimensions will change the _verticalViewport.pixels, we should
    // rebuild — but only while there is something above to build.
    //
    // The gap at the top also appears when the offset is simply out of range, a
    // hair above the first line, left by physics that have not settled yet.
    // Rebuilding cannot close that gap: line 0 is already the first one shown.
    // Layout then asked for layout, and the ballistic activity that would have
    // pulled the offset back to zero was restarted by every frame and never got
    // to run. The offset stayed a fraction of a point above the top and the
    // editor shuddered there for as long as the file was open.
    if (_displayParagraphs.first.index > 0 && _displayParagraphs.first.offset.dy > _verticalViewport.pixels + paddingTop) {
      _updateDisplayRenderParagraphs(cycle + 1);
      return;
    }

    _reportVisibleParagraphs();
  }

  void _reportVisibleParagraphs() {
    final top = _verticalViewport.pixels;
    final bottom = top + size.height;
    final visible = _displayParagraphs.where((paragraph) =>
      paragraph.bottom > top && paragraph.top < bottom
    ).toList();
    onVisibleLines(visible.isEmpty ? null : (visible.first.index, visible.last.index));
    _onRenderParagraphsChanged(visible.map((e) => e.copyWith(
      offset: Offset(e.offset.dx - (_horizontalViewport?.pixels ?? 0) , e.offset.dy - _verticalViewport.pixels)
    )).toList());
  }

  void _paintLineBackgrounds(Canvas canvas, Offset offset) {
    final background = _lineBackground;
    final gaps = _displayGaps;
    final paintGap = _gaps?.paint;
    if (background == null && paintGap == null) return;
    final top = _verticalViewport.pixels;
    final bottom = top + size.height;
    canvas.save();
    canvas.clipRect(offset & size);
    if (background != null) {
      for (final paragraph in _displayParagraphs) {
        final color = background(paragraph.index);
        if (color == null) continue;
        _paint.color = color;
        canvas.drawRect(Rect.fromLTWH(offset.dx, offset.dy + paragraph.top - top,
            size.width, paragraph.bottom - paragraph.top), _paint);
      }
    }
    if (gaps != null && paintGap != null) {
      final first = _firstLineAtRow(((top - paddingTop) / _preferredLineHeight).floor(), gaps);
      final last = _firstLineAtRow(((bottom - paddingTop) / _preferredLineHeight).floor(), gaps);
      for (var line = first; line <= last; line++) {
        final rows = gaps.rowsBefore[line] ?? 0;
        final start = paddingTop + (line + gaps._through(line) - rows) * _preferredLineHeight;
        final firstRow = max(0, ((top - start) / _preferredLineHeight).floor());
        final endRow = min(rows, ((bottom - start) / _preferredLineHeight).ceil());
        for (var row = firstRow; row < endRow; row++) {
          paintGap(canvas, Rect.fromLTWH(offset.dx,
              offset.dy + start - top + row * _preferredLineHeight,
              size.width, _preferredLineHeight), _gapDocLine(line), row);
        }
      }
    }
    canvas.restore();
  }

  void _drawText(Canvas canvas, Offset offset) {
    if (_displayParagraphs.isEmpty) {
      return;
    }
    canvas.save();
    canvas.translate(offset.dx, offset.dy);
    for (final CodeLineRenderParagraph paragraph in _displayParagraphs) {
      final Offset drawOffset = paragraph.offset - paintOffset;
      paragraph.draw(canvas, drawOffset);
      if (paragraph.index == _selection.extentIndex &&
          _composing.isValid && !_composing.isCollapsed) {
        _drawComposingUnderline(canvas, paragraph, drawOffset);
      }
      _drawChunkIndicatorIfNeeded(canvas, paragraph, drawOffset);
    }
    canvas.restore();
  }

  void _drawComposingUnderline(
    Canvas canvas,
    CodeLineRenderParagraph paragraph,
    Offset offset,
  ) {
    final color = _composingUnderlineColor ?? _textStyle.color;
    if (color == null || _composing.start >= paragraph.length) return;
    final paint = Paint()..color = color..strokeWidth = 2;
    final range = TextRange(
      start: _composing.start,
      end: min(_composing.end, paragraph.length),
    );
    for (final rect in paragraph.getRangeRects(range)) {
      canvas.drawLine(rect.bottomLeft + offset, rect.bottomRight + offset, paint);
    }
  }

  void _drawChunkIndicatorIfNeeded(Canvas canvas, CodeLineRenderParagraph paragraph, Offset offset) {
    if (!paragraph.chunkParent && !paragraph.chunkLongText) {
      return;
    }
    final Color? chunkIndicatorColor = _chunkIndicatorColor ?? _textStyle.color?.withAlpha(128);
    if (chunkIndicatorColor == null || chunkIndicatorColor == Colors.transparent) {
      return;
    }
    final Offset? end = paragraph.getOffset(TextPosition(offset: paragraph.length));
    if (end == null) {
      return;
    }
    final Rect region = _drawChunkIndicator(canvas, chunkIndicatorColor, offset + end);
    _chunkIndicators.add(_CodeChunkIndicator(region, paragraph.index, paragraph.chunkParent));
  }

  Rect _drawChunkIndicator(Canvas canvas, Color color, Offset offset) {
    _paint.color = color;
    final double dy = _preferredLineHeight / 2 + 1;
    const double radius = 1;
    const double start = 3;
    const double interval = 3;
    canvas.drawCircle(offset + Offset(start, dy), radius, _paint);
    canvas.drawCircle(offset + Offset(start + interval, dy), radius, _paint);
    canvas.drawCircle(offset + Offset(start + interval * 2, dy), radius, _paint);
    return Rect.fromLTWH(offset.dx + start - radius, offset.dy, start + interval * 2 + radius, _preferredLineHeight);
  }

  void _drawHandleLayer(PaintingContext context, LayerLink layer, Offset position, Offset offset) {
    final Offset point = Offset(
      clampDouble(position.dx, 0.0, size.width),
      clampDouble(position.dy, 0.0, size.height),
    );
    context.pushLayer(
      LeaderLayer(link: layer, offset: point + offset),
      super.paint,
      Offset.zero,
    );
  }

  void _updateSelectionExtentsVisibility(Offset effectiveOffset) {
    if (!kIsAndroid && !kIsIOS) {
      return;
    }
    final Rect visibleRegion = Offset.zero & size;
    // Check if the selection is visible with an approximation because a
    // difference between rounded and unrounded values causes the caret to be
    // reported as having a slightly (< 0.5) negative y offset. This rounding
    // happens in paragraph.cc's layout and TextPainter's
    // _applyFloatingPointHack. Ideally, the rounding mismatch will be fixed and
    // this can be changed to be a strict check instead of an approximation.
    const double visibleRegionSlop = 0.5;
    final Offset? startOffset = calculateTextPositionViewportOffset(_selection.start);
    if (startOffset == null) {
      _selectionStartInViewport.value = false;
    } else {
      _selectionStartInViewport.value = visibleRegion
        .inflate(visibleRegionSlop)
        .contains(startOffset);
    }
    final Offset? endOffset = calculateTextPositionViewportOffset(_selection.end);
    if (endOffset == null) {
      _selectionEndInViewport.value = false;
    } else {
      _selectionEndInViewport.value = visibleRegion
        .inflate(visibleRegionSlop)
        .contains(endOffset.dy < 0 ? endOffset : endOffset + Offset(0, _preferredLineHeight));
    }
  }

  void _calculatePreferredLineHeight() {
    final TextPainter painter = TextPainter(
      textDirection: TextDirection.ltr,
    );
    painter.text = TextSpan(
      text: '0',
      style: _textStyle,
    );
    _preferredLineHeight = painter.preferredLineHeight;
    _foregroundRender.find<_CodeFieldCursorPainter>().height = painter.preferredLineHeight;
    _foregroundRender.find<_CodeFieldFloatingCursorPainter>().height = painter.preferredLineHeight;
  }

  void _onCursorVisibleChanged() {
    _foregroundRender.find<_CodeFieldCursorPainter>().visible = _showCursorNotifier.value;
  }

  void _onFloatingCursorChanged() {
    _foregroundRender.find<_CodeFieldFloatingCursorPainter>().position = _floatingCursorNotifier.value;
  }

  bool isValidPointer(Offset localPosition) {
    if (localPosition.dx <= 0 || localPosition.dx >= size.width - _verticalScrollbarWidth) {
      return false;
    }
    if (localPosition.dy <= 0) {
      return false;
    }
    if (localPosition.dy >= size.height - ((_horizontalViewportSize ?? -1) <= 0 ? 0 : _horizontalScrollbarHeight)) {
      return false;
    }
    return true;
  }

  bool isValidPointer2(Offset globalPosition) {
    final Offset localPosition = globalToLocal(globalPosition);
    return isValidPointer(localPosition);
  }

  CodeLineRange? _selectWord(Offset localPosition) {
    final Offset offset = localPosition + paintOffset;
    final CodeLineRenderParagraph? target = _findDisplayRenderParagraph(offset);
    if (target == null) {
      return null;
    }
    final CodeLineRange range = target.getWord(offset - target.offset);
    if (range.isCollapsed) {
      return null;
    }
    return range;
  }

  CodeLineRenderParagraph? _findDisplayRenderParagraph(Offset offset, [bool canOverflow = false]) {
    for (final CodeLineRenderParagraph paragraph in _displayParagraphs) {
      if (paragraph.inVerticalRange(offset)) {
        return paragraph;
      }
    }
    if (canOverflow && _displayParagraphs.isNotEmpty) {
      final CodeLineRenderParagraph top = _displayParagraphs.first;
      if (offset.dy <= top.bottom) {
        return top;
      }
      final CodeLineRenderParagraph bottom = _displayParagraphs.last;
      if (offset.dy >= bottom.top) {
        return bottom;
      }
    }
    return null;
  }

  void _alignTopEdge({
    double? offset
  }) {
    final double position = offset ?? _verticalViewport.pixels;
    if (position < paddingTop) {
      _verticalViewport.jumpTo(max(position, 0));
    } else {
      final double scroll = position ~/ _preferredLineHeight * _preferredLineHeight + paddingTop;
      if (scroll < _verticalViewport.pixels) {
        _verticalViewport.jumpTo(scroll);
      }
    }
  }

  void _alignBottomEdge({
    double? offset
  }) {
    final double? viewportMax = _verticalViewportSize;
    if (viewportMax == null) {
      return;
    }
    final double position = offset ?? _verticalViewport.pixels;
    if (position > viewportMax - paddingBottom) {
      _verticalViewport.jumpTo(min(position, viewportMax));
    } else {
      final double delta = (size.height / _preferredLineHeight).ceil() * _preferredLineHeight - size.height;
      final double scroll = position ~/ _preferredLineHeight * _preferredLineHeight + delta + paddingTop;
      if (scroll > _verticalViewport.pixels) {
        _verticalViewport.jumpTo(min(scroll, viewportMax));
      }
    }
  }

  List<CodeLineRenderParagraph> _buildDisplayRenderParagraphs(int startIndex, double maxWidth) {
    double offset = startIndex * _preferredLineHeight;
    final List<CodeLineRenderParagraph> paragraphs = [];
    for (int i = startIndex; i < _codes.length; i++) {
      final IParagraph paragraph = _buildParagraph(i, maxWidth);
      _displayParagraphs.add(CodeLineRenderParagraph(
        index: i,
        paragraph: paragraph,
        offset: Offset(paddingLeft, offset + paddingTop),
        chunkParent: _codes[i].chunkParent,
        chunkLongText: paragraph.trucated,
      ));
      offset += paragraph.height;
      if (offset + paddingTop >= _verticalViewport.pixels + size.height) {
        break;
      }
    }
    return paragraphs;
  }

  IParagraph _buildParagraph(int index, [double? maxWidth]) {
    return _paragraphs.build(
      index: index,
      style: _textStyle,
      maxWidth: maxWidth ?? (_horizontalViewport == null ? size.width - padding.horizontal : double.infinity),
      maxLengthSingleLineRendering: _maxLengthSingleLineRendering,
    );
  }

}

class _CodeChunkIndicator {

  final Rect region;
  final int index;
  final bool canExpand;

  const _CodeChunkIndicator(this.region, this.index, this.canExpand);
}

abstract class _CodeFieldExtraPainter extends ChangeNotifier {

  void paint(Canvas canvas, Size size, _CodeFieldRender render);

}

class _CodeFieldExtraRender extends RenderBox {

  final List<_CodeFieldExtraPainter> painters;

  _CodeFieldExtraRender({
    required this.painters
  });

  @override
  _CodeFieldRender? get parent => super.parent as _CodeFieldRender?;

  @override
  bool get isRepaintBoundary => true;

  @override
  bool get sizedByParent => true;

  @override
  void paint(PaintingContext context, Offset offset) {
    final _CodeFieldRender? parent = this.parent;
    assert(parent != null);
    final Canvas canvas = context.canvas;
    canvas.save();
    canvas.clipRect(Rect.fromLTWH(offset.dx, offset.dy, size.width, size.height));
    for (final _CodeFieldExtraPainter painter in painters) {
      painter.paint(context.canvas, size, parent!);
    }
    canvas.restore();
  }

  @override
  void attach(PipelineOwner owner) {
    super.attach(owner);
    for (final _CodeFieldExtraPainter painter in painters) {
      painter.addListener(markNeedsPaint);
    }
  }

  @override
  void detach() {
    for (final _CodeFieldExtraPainter painter in painters) {
      painter.removeListener(markNeedsPaint);
    }
    super.detach();
  }

  @override
  Size computeDryLayout(BoxConstraints constraints) => constraints.biggest;

  T find<T extends _CodeFieldExtraPainter>() {
    T? result;
    for (final _CodeFieldExtraPainter painter in painters) {
      if (painter is T) {
        result = painter;
        break;
      }
    }
    assert(result != null, 'Failed to find $T');
    return result!;
  }
}

class _CodeCursorLinePainter extends _CodeFieldExtraPainter {

  final Paint _paint;
  Color? _color;
  CodeLineSelection _selection;

  _CodeCursorLinePainter(this._color, this._selection) : _paint = Paint() {
    _paint
    ..style = PaintingStyle.stroke
    ..strokeWidth = 1;
  }

  set color(Color? value) {
    if (_color == value) {
      return;
    }
    _color = value;
    notifyListeners();
  }

  set selection(CodeLineSelection value) {
    if (_selection == value) {
      return;
    }
    _selection = value;
    notifyListeners();
  }

  @override
  void paint(Canvas canvas, Size size, _CodeFieldRender render) {
    if (_color == null || _color == Colors.transparent || _color!.a == 0) {
      return;
    }
    if (!_selection.isCollapsed) {
      return;
    }
    final CodeLineRenderParagraph? paragraph = render.findDisplayParagraphByLineIndex(_selection.extentIndex);
    if (paragraph == null) {
      return;
    }
    Offset? offset = paragraph.getOffset(_selection.extent);
    if (offset == null) {
      return;
    }
    offset += paragraph.offset - render.paintOffset;
    if (offset.dy + paragraph.preferredLineHeight < 0 || offset.dy >= size.height) {
      return;
    }
    _paint.color = _color!;
    canvas.drawLine(Offset(0, offset.dy), Offset(size.width, offset.dy), _paint);
    canvas.drawLine(Offset(0, offset.dy + paragraph.preferredLineHeight),
      Offset(size.width, offset.dy + paragraph.preferredLineHeight), _paint);
  }

}

abstract class _CodeFieldSelectionsPainter extends _CodeFieldExtraPainter {

  static const Offset _newLinePadding = Offset(5.0, 0.0);

  final Paint _paint;
  Color _color;
  List<CodeLineSelection> _selections;

  // KRILL(multi-cursor): Only normalized editor selections can be searched by line.
  final bool _ordered;
  int _lastPaintedSelectionCount = 0;

  _CodeFieldSelectionsPainter(this._color, this._selections, {bool ordered = false})
    : _ordered = ordered, _paint = Paint();

  set color(Color value) {
    if (_color == value) {
      return;
    }
    _color = value;
    notifyListeners();
  }

  set selections(List<CodeLineSelection> value) {
    if (listEquals(_selections, value)) {
      return;
    }
    _selections = value;
    notifyListeners();
  }

  // KRILL(multi-cursor): Use the same viewport-filtered geometry for paint and tests.
  @override
  void paint(Canvas canvas, Size size, _CodeFieldRender render) {
    _lastPaintedSelectionCount = 0;
    _paint.color = _color;
    for (final rect in rects(render, countPaint: true)) {
      canvas.drawRect(rect, _paint);
    }
  }

  Iterable<Rect> rects(_CodeFieldRender render, {bool countPaint = false}) sync* {
    if (_color == Colors.transparent || _color.a == 0) return;
    final paragraphs = render.displayParagraphs;
    if (paragraphs.isEmpty) return;
    final visible = _ordered ? _visibleSelections(_selections, paragraphs) : _selections;
    for (final selection in visible) {
      if (countPaint) _lastPaintedSelectionCount++;
      if (selection.isCollapsed) {
        continue;
      }
      int startIndex;
      int endIndex;
      for (final CodeLineRenderParagraph paragraph in paragraphs) {
        final CodeLinePosition start = selection.start;
        final CodeLinePosition end = selection.end;
        if (paragraph.index < start.index || paragraph.index > end.index) {
          continue;
        }
        if (paragraph.index == start.index) {
          startIndex = start.offset;
        } else {
          startIndex = 0;
        }
        if (paragraph.index == end.index) {
          endIndex = end.offset;
        } else {
          endIndex = paragraph.length;
        }
        final List<Rect> rects;
        if (startIndex == endIndex) {
          final Offset? offset = paragraph.getOffset(TextPosition(offset: startIndex));
          if (offset == null) {
            rects = const [];
          } else {
            rects = [
              Rect.fromLTWH(offset.dx, offset.dy, 0, paragraph.preferredLineHeight)
            ];
          }
        } else {
          rects = paragraph.getRangeRects(TextRange(
            start: startIndex,
            end: endIndex
          ));
        }
        if (rects.isEmpty) {
          continue;
        }
        for (final Rect rect in rects) {
          if (rect == rects.last && paragraph.index < end.index) {
            yield Rect.fromPoints(rect.topLeft, rect.bottomRight + _newLinePadding)
                .shift(paragraph.offset - render.paintOffset);
          } else if (!rect.isEmpty) {
            yield rect.shift(paragraph.offset - render.paintOffset);
          }
        }
      }
    }
  }

}

class _CodeFieldSelectionPainter extends _CodeFieldSelectionsPainter {

  // KRILL(multi-cursor): Editor ranges are sorted and do not overlap.
  _CodeFieldSelectionPainter(Color color, List<CodeLineSelection> selections) :
    super(color, selections, ordered: true);

}

class _CodeFieldHighlightPainter extends _CodeFieldSelectionsPainter {

  _CodeFieldHighlightPainter(super.color, super.selections);

}

class _CodeFieldCursorPainter extends _CodeFieldExtraPainter {

  // KRILL(multi-cursor): Resolve only the visible extents on each paint.
  final Paint _paint;
  CodeLineSelections _selections;
  Color _color;
  double _width;
  double _height;
  bool _visible;

  _CodeFieldCursorPainter({
    required CodeLineSelections selections,
    required Color color,
    required double width,
    required double height,
    required bool visible,
  }) : _selections = selections,
    _color = color,
    _width = width,
    _height = height,
    _visible = visible,
    _paint = Paint();

  set selections(CodeLineSelections value) {
    if (_selections == value) return;
    _selections = value;
    notifyListeners();
  }

  set color(Color value) {
    if (_color == value) {
      return;
    }
    _color = value;
    notifyListeners();
  }

  double get width => _width;

  set width(double value) {
    if (_width == value) {
      return;
    }
    _width = value;
    notifyListeners();
  }

  set height(double value) {
    if (_height == value) {
      return;
    }
    _height = value;
    notifyListeners();
  }

  set visible(bool value) {
    if (_visible == value) {
      return;
    }
    _visible = value;
    notifyListeners();
  }

  // KRILL(multi-cursor): Draw all visible carets on the same blink phase.
  @override
  void paint(Canvas canvas, Size size, _CodeFieldRender render) {
    _paint.color = _color;
    for (final rect in rects(size, render)) {
      canvas.drawRRect(RRect.fromRectXY(rect, _width / 2, _width / 2), _paint);
    }
  }

  Iterable<Rect> rects(Size size, _CodeFieldRender render) sync* {
    if (!_visible || _color == Colors.transparent || _color.a == 0) return;
    if (!_selections.isMultiple && !_selections.primary.isCollapsed) return;
    for (final selection in _visibleSelections(_selections.items, render.displayParagraphs)) {
      final position = selection.extent;
      final paragraph = render.findDisplayParagraphByLineIndex(position.index);
      final target = paragraph?.getOffset(position);
      if (paragraph == null || target == null) continue;
      final offset = target + paragraph.offset - render.paintOffset;
      if (offset.dx + _width < 0 || offset.dx >= size.width ||
          offset.dy + _height < 0 || offset.dy >= size.height) continue;
      yield Rect.fromLTWH(offset.dx - _width / 2, offset.dy, _width, _height);
    }
  }

}

class _CodeFieldFloatingCursorPainter extends _CodeFieldExtraPainter {

  final Paint _paint;
  _FloatingCursorState _position;
  Color _color;
  double _width;
  double _height;

  _CodeFieldFloatingCursorPainter({
    required _FloatingCursorState position,
    required Color color,
    required double width,
    required double height,
  }) : _position = position,
    _color = color,
    _width = width,
    _height = height,
    _paint = Paint();

  set position(_FloatingCursorState value) {
    if (_position == value) {
      return;
    }
    _position = value;
    notifyListeners();
  }

  set color(Color value) {
    if (_color == value) {
      return;
    }
    _color = value;
    notifyListeners();
  }

  double get width => _width;

  set width(double value) {
    if (_width == value) {
      return;
    }
    _width = value;
    notifyListeners();
  }

  double get height => _height;

  set height(double value) {
    if (_height == value) {
      return;
    }
    _height = value;
    notifyListeners();
  }

  @override
  void paint(Canvas canvas, Size size, _CodeFieldRender render) {
    if (!_position.isActive() || _color == Colors.transparent || _color.a == 0) {
      return;
    }
    _drawFloatingCaret(canvas, _position.floatingCursorOffset!, size);
    if (_position.previewCursorOffset != null) {
      _drawPreviewCursor(canvas, _position.previewCursorOffset!, size);
    }
  }

  void _drawFloatingCaret(Canvas canvas, Offset offset, Size size) {
    final caretRect = RRect.fromRectXY(
      Rect.fromLTWH(offset.dx - _width / 2, offset.dy, _width, _height),
      _width / 2,
      _width / 2,
    );
    final path = Path()..addRRect(caretRect);

    canvas.drawShadow(
      path,
      Colors.black,
      4.0,
      true,
    );

    _paint.color = _color;
    canvas.drawRRect(RRect.fromRectXY(Rect.fromLTWH(offset.dx - _width / 2, offset.dy, _width, _height), _width / 2, _width / 2), _paint);
  }

  void _drawPreviewCursor(Canvas canvas, Offset offset, Size size) {
    _paint.color = _color.withAlpha(150);
    canvas.drawRRect(RRect.fromRectXY(Rect.fromLTWH(offset.dx - _width / 2, offset.dy, _width, _height), _width / 2, _width / 2), _paint);
  }

}

extension _GlobalKeyExtension on GlobalKey {

  _CodeFieldRender? get render {
    final BuildContext? context = currentContext;
    if (context is! RenderObjectElement || !context.mounted) {
      return null;
    }

    final RenderObject render = context.renderObject;
    if (render is! _CodeFieldRender || !render.attached || !render.hasSize) {
      return null;
    }

    return render;
  }

}
