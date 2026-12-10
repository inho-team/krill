import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import '../../theme/tokens.dart';
import '../diff_layout.dart';
import '../document.dart';
import '../line_diff.dart';
import 'editor_view.dart';
import 'gutter.dart';

enum DiffMode { sideBySide, inline }

class DiffView extends StatefulWidget {
  const DiffView({
    super.key,
    required this.right,
    required this.base,
    required this.mode,
    this.onComment,
    this.onSave,
    this.onCompareDisk,
    this.onClose,
    this.readOnly = false,
    this.gutter,
    this.rightEditorKey,
  });

  final EditorDocument right;
  final String base;
  final DiffMode mode;
  final void Function(int startLine, int endLine)? onComment;
  final VoidCallback? onSave, onClose, onCompareDisk;
  final bool readOnly;
  final GutterModel? gutter;
  final GlobalKey<CodeEditorState>? rightEditorKey;

  @override
  State<DiffView> createState() => _DiffViewState();
}

class _DiffViewState extends State<DiffView> {
  final _leftScroll = CodeScrollController();
  final _rightScroll = CodeScrollController();
  final _leftGaps = CodeLineGaps();
  final _rightGaps = CodeLineGaps();
  final _inlineGaps = CodeLineGaps();
  late EditorDocument _left;
  late List<String> _baseLines;
  DiffLayout? _layout;
  InlineLayout? _inline;
  CodeLines? _rightCodes;
  Timer? _debounce;
  int _revision = 0;
  bool _synchronizing = false;

  @override
  void initState() {
    super.initState();
    _leftGaps.paint = _paintGap;
    _rightGaps.paint = _paintGap;
    _inlineGaps.paint = _paintRemoved;
    _replaceBase();
    widget.right.addListener(_edited);
    _listen(_leftScroll.verticalScroller, _rightScroll.verticalScroller);
    _listen(_rightScroll.verticalScroller, _leftScroll.verticalScroller);
    _listen(_leftScroll.horizontalScroller, _rightScroll.horizontalScroller);
    _listen(_rightScroll.horizontalScroller, _leftScroll.horizontalScroller);
    unawaited(_recompute());
  }

  void _replaceBase() {
    _baseLines = editorLines(widget.base);
    _left = EditorDocument(
      path: widget.right.path,
      rpc: widget.right.rpc,
      autoLease: false,
    );
    _left.controller.text = widget.base;
  }

  @override
  void didUpdateWidget(DiffView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.base != widget.base || oldWidget.right != widget.right) {
      final old = _left;
      _replaceBase();
      scheduleMicrotask(old.dispose);
      oldWidget.right.removeListener(_edited);
      widget.right.addListener(_edited);
      _debounce?.cancel();
      unawaited(_recompute());
    }
  }

  void _listen(ScrollController source, ScrollController target) {
    source.addListener(() {
      if (_synchronizing ||
          widget.mode != DiffMode.sideBySide ||
          !source.hasClients ||
          !target.hasClients ||
          !target.position.hasContentDimensions) {
        return;
      }
      final offset = source.offset.clamp(0.0, target.position.maxScrollExtent);
      if (target.offset == offset) return;
      _synchronizing = true;
      try {
        target.jumpTo(offset);
      } finally {
        _synchronizing = false;
      }
    });
  }

  void _edited() {
    final codes = widget.right.controller.codeLines;
    if (identical(codes, _rightCodes)) return;
    _revision++;
    _rightCodes = codes;
    _debounce?.cancel();
    _debounce = Timer(
      const Duration(milliseconds: 300),
      () => unawaited(_recompute()),
    );
  }

  Future<void> _recompute() async {
    final rev = ++_revision;
    final right = widget.right.controller;
    _rightCodes = right.codeLines;
    final lines = editorLines(right.text);
    final hunks = await lineDiffAsync(_baseLines, lines);
    if (!mounted || rev != _revision) return;
    final layout = DiffLayout.fromHunks(hunks, _baseLines.length, lines.length);
    final inline = InlineLayout.fromHunks(hunks, _baseLines);
    setState(() {
      _layout = layout;
      _inline = inline;
      _leftGaps.rowsBefore = layout.leftGaps;
      _rightGaps.rowsBefore = layout.rightGaps;
      _inlineGaps.rowsBefore = inline.removedBefore.map(
        (line, rows) => MapEntry(line, rows.length),
      );
    });
  }

  @override
  void dispose() {
    _debounce?.cancel();
    widget.right.removeListener(_edited);
    _left.dispose();
    _leftScroll.dispose();
    _rightScroll.dispose();
    _leftGaps.dispose();
    _rightGaps.dispose();
    _inlineGaps.dispose();
    super.dispose();
  }

  void _paintGap(Canvas canvas, Rect rect, int line, int row) =>
      canvas.drawRect(rect, Paint()..color = KrillEditorColors.diffGap);

  void _paintRemoved(Canvas canvas, Rect rect, int line, int row) {
    canvas.drawRect(rect, Paint()..color = KrillEditorColors.diffRemoved);
    final lines = _inline?.removedBefore[line];
    if (lines == null || row >= lines.length) return;
    final painter = TextPainter(
      text: TextSpan(text: lines[row], style: KrillType.editor),
      textDirection: TextDirection.ltr,
      maxLines: 1,
    )..layout(maxWidth: rect.width);
    painter.paint(canvas, rect.topLeft + const Offset(KrillSpace.rowX, 0));
    painter.dispose();
  }

  Color? _color(RowKind? kind) => switch (kind) {
    RowKind.removed => KrillEditorColors.diffRemoved,
    RowKind.added => KrillEditorColors.diffAdded,
    RowKind.modified => KrillEditorColors.diffModified,
    null => null,
  };

  @override
  Widget build(BuildContext context) {
    final deleted = widget.right.failure == OpenFailure.notFound;
    final left = EditorView(
      key: const ValueKey('diff-left'),
      doc: _left,
      forceReadOnly: true,
      gaps: deleted ? null : _leftGaps,
      scrollController: _leftScroll,
      lineBackground: (line) => deleted
          ? KrillEditorColors.diffRemoved
          : _color(_layout?.leftKinds[line]),
    );
    if (deleted) return left;
    final inline = widget.mode == DiffMode.inline;
    final right = EditorView(
      key: const ValueKey('diff-right'),
      editorKey: widget.rightEditorKey,
      doc: widget.right,
      forceReadOnly: widget.readOnly,
      gaps: inline ? _inlineGaps : _rightGaps,
      scrollController: _rightScroll,
      gutter: widget.gutter,
      onSave: widget.onSave,
      onCompareDisk: widget.onCompareDisk,
      onClose: widget.onClose,
      lineBackground: (line) =>
          _color(inline ? _inline?.kinds[line] : _layout?.rightKinds[line]),
    );
    if (inline) return right;
    return Row(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Expanded(child: left),
        const VerticalDivider(
          width: KrillSizes.border,
          thickness: KrillSizes.border,
        ),
        Expanded(child: right),
      ],
    );
  }
}
