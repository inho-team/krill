import 'dart:math';

import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../theme/tokens.dart';
import '../decorations.dart';
import '../syntax.dart';
import '../unified_diff.dart';
import 'inline_diff.dart';

class MobileCodeController extends ChangeNotifier {
  int _anchor = 0;

  /// Keeps wrapped rows lazy when jumping to a document position.
  void jumpToRow(int index) {
    _anchor = index;
    notifyListeners();
  }
}

class MobileCodeView extends StatefulWidget {
  const MobileCodeView({
    super.key,
    required this.itemCount,
    required this.rowBuilder,
    required this.maxLineNumber,
    this.controller,
    this.syntaxFor,
    this.onFoldTap,
    this.onGutterTap,
    this.onViewportChanged,
    this.onVisibleLines,
  });

  final int itemCount, maxLineNumber;
  final DiffRow Function(int index) rowBuilder;
  final MobileCodeController? controller;
  final List<SyntaxSpan>? Function(CodeRow row)? syntaxFor;
  final ValueChanged<int>? onFoldTap, onGutterTap;
  final void Function(int first, int last)? onViewportChanged, onVisibleLines;

  @override
  State<MobileCodeView> createState() => _MobileCodeViewState();
}

class _MobileCodeViewState extends State<MobileCodeView> {
  final _viewport = GlobalKey();
  final _center = GlobalKey();
  final _children = <int, BuildContext>{};
  bool _scheduled = false;
  int _generation = 0;
  (int, int)? _lastRows;

  @override
  void initState() {
    super.initState();
    widget.controller?.addListener(_jump);
  }

  @override
  void didUpdateWidget(MobileCodeView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.controller != oldWidget.controller) {
      oldWidget.controller?.removeListener(_jump);
      widget.controller?.addListener(_jump);
    }
    if (widget.itemCount != oldWidget.itemCount) _lastRows = null;
  }

  @override
  void dispose() {
    widget.controller?.removeListener(_jump);
    super.dispose();
  }

  void _jump() {
    setState(() {
      _generation++;
      _lastRows = null;
      _children.clear();
    });
  }

  void _scheduleViewport() {
    if (_scheduled ||
        (widget.onViewportChanged == null && widget.onVisibleLines == null)) {
      return;
    }
    _scheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _scheduled = false;
      if (mounted) _reportViewport();
    });
  }

  void _reportViewport() {
    final viewport = _viewport.currentContext?.findRenderObject();
    if (viewport is! RenderBox || !viewport.hasSize) return;
    final visible = <int>[];
    _children.removeWhere((index, child) {
      if (!child.mounted || index >= widget.itemCount) return true;
      final box = child.findRenderObject();
      if (box is RenderBox && box.attached && box.hasSize) {
        final top = box.localToGlobal(Offset.zero, ancestor: viewport).dy;
        if (top < viewport.size.height && top + box.size.height > 0) {
          visible.add(index);
        }
      }
      return false;
    });
    if (visible.isEmpty) return;
    final first = visible.reduce(min);
    final last = visible.reduce(max);
    if (_lastRows == (first, last)) return;
    _lastRows = (first, last);
    widget.onViewportChanged?.call(first, last);
    if (widget.onVisibleLines case final callback?) {
      final lines = [
        for (var i = first; i <= last; i++)
          if (widget.rowBuilder(i) case CodeRow(:final newLine?)) newLine,
      ];
      if (lines.isNotEmpty) callback(lines.first, lines.last);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (widget.itemCount == 0) return const SizedBox.expand();
    _scheduleViewport();
    final anchor = (widget.controller?._anchor ?? 0).clamp(
      0,
      widget.itemCount - 1,
    );
    final gutterWidth = max(
      48.0,
      widget.maxLineNumber.toString().length *
              MediaQuery.textScalerOf(context).scale(8) +
          10,
    );
    return SizedBox.expand(
      key: _viewport,
      child: NotificationListener<ScrollNotification>(
        onNotification: (_) {
          _scheduleViewport();
          return false;
        },
        child: CustomScrollView(
          key: ValueKey(_generation),
          center: _center,
          slivers: [
            if (anchor > 0)
              SliverList.builder(
                itemCount: anchor,
                itemBuilder: (_, index) =>
                    _row(anchor - index - 1, gutterWidth),
              ),
            SliverList.builder(
              key: _center,
              itemCount: widget.itemCount - anchor,
              itemBuilder: (_, index) => _row(anchor + index, gutterWidth),
            ),
          ],
        ),
      ),
    );
  }

  Widget _row(int index, double gutterWidth) => Builder(
    builder: (context) {
      _children[index] = context;
      return switch (widget.rowBuilder(index)) {
        FoldRow(:final hiddenCount) => TextButton(
          onPressed: widget.onFoldTap == null
              ? null
              : () => widget.onFoldTap!(index),
          child: Text(AppLocalizations.of(context).editor_m_fold(hiddenCount)),
        ),
        final CodeRow row => _CodeCell(
          row: row,
          syntax: widget.syntaxFor?.call(row) ?? const [],
          gutterWidth: gutterWidth,
          onTap: widget.onGutterTap == null
              ? null
              : () => widget.onGutterTap!(index),
        ),
      };
    },
  );
}

class _CodeCell extends StatelessWidget {
  const _CodeCell({
    required this.row,
    required this.syntax,
    required this.gutterWidth,
    this.onTap,
  });

  final CodeRow row;
  final List<SyntaxSpan> syntax;
  final double gutterWidth;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final (sign, color) = switch (row.kind) {
      PatchLineKind.added => ('+', KrillEditorColors.diffAdded),
      PatchLineKind.removed => ('−', KrillEditorColors.diffRemoved),
      PatchLineKind.context => ('', Colors.transparent),
    };
    final number = row.newLine ?? row.oldLine;
    final text = row.text.endsWith('\r')
        ? row.text.substring(0, row.text.length - 1)
        : row.text;
    return ColoredBox(
      color: color,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SizedBox(
            width: gutterWidth,
            child: InkWell(
              onTap: onTap,
              child: ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 48),
                child: Align(
                  alignment: Alignment.center,
                  child: Text(
                    number?.toString() ?? '',
                    style: KrillType.mobileMeta,
                  ),
                ),
              ),
            ),
          ),
          SizedBox(
            width: 14,
            child: Padding(
              padding: const EdgeInsets.only(top: 14),
              child: Text(sign),
            ),
          ),
          Expanded(
            child: Padding(
              padding: const EdgeInsets.only(
                top: 14,
                bottom: 14,
                right: KrillSpace.mobileEdge,
              ),
              child: RichText(
                textScaler: MediaQuery.textScalerOf(context),
                text: applyRangeStyles(text, KrillType.mobileTerminal, [
                  for (final span in syntax)
                    if (KrillEditorColors.syntax[span.kind] case final color?)
                      RangeStyle(span.start, span.end, TextStyle(color: color)),
                ]),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
