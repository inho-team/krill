import 'dart:math';

import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../theme/tokens.dart';
import '../decorations.dart';
import '../diagnostics.dart';
import '../syntax.dart';
import '../unified_diff.dart';
import 'diagnostics_sheet.dart';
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
    this.underlinesFor,
    this.onDiagnosticTap,
    this.onFoldTap,
    this.onGutterTap,
    this.onViewportChanged,
    this.onVisibleLines,
  });

  final int itemCount, maxLineNumber;
  final DiffRow Function(int index) rowBuilder;
  final MobileCodeController? controller;
  final List<SyntaxSpan>? Function(CodeRow row)? syntaxFor;
  final List<UnderlineRange> Function(CodeRow row)? underlinesFor;
  final Future<void> Function(CodeRow row)? onDiagnosticTap;
  final ValueChanged<int>? onFoldTap;
  final Future<void> Function(int index)? onGutterTap;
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
          underlines: widget.underlinesFor?.call(row) ?? const [],
          onDiagnosticTap: widget.onDiagnosticTap == null
              ? null
              : () => widget.onDiagnosticTap!(row),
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
    required this.underlines,
    this.onDiagnosticTap,
    this.onTap,
  });

  final CodeRow row;
  final List<SyntaxSpan> syntax;
  final double gutterWidth;
  final List<UnderlineRange> underlines;
  final Future<void> Function()? onDiagnosticTap;
  final Future<void> Function()? onTap;

  @override
  Widget build(BuildContext context) {
    final (sign, color) = switch (row.kind) {
      PatchLineKind.added => ('+', KrillEditorColors.diffAdded),
      PatchLineKind.removed => ('−', KrillEditorColors.diffRemoved),
      PatchLineKind.context => ('', Colors.transparent),
    };
    final number = row.newLine ?? row.oldLine;
    final severity = underlines.any((item) => item.severity == 'error')
        ? 'error'
        : underlines.any((item) => item.severity == 'warning')
        ? 'warning'
        : underlines.firstOrNull?.severity;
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
            child: _CommentGutterButton(
              action: onTap,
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
          if (severity != null && onDiagnosticTap != null)
            _DiagnosticGutterButton(
              severity: severity,
              action: onDiagnosticTap!,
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
                  for (final underline in underlines)
                    RangeStyle(
                      underline.start,
                      underline.end,
                      TextStyle(
                        decoration: TextDecoration.underline,
                        decorationStyle: TextDecorationStyle.wavy,
                        decorationColor: diagnosticColor(underline.severity),
                      ),
                    ),
                ]),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _DiagnosticGutterButton extends StatefulWidget {
  const _DiagnosticGutterButton({required this.severity, required this.action});
  final String severity;
  final Future<void> Function() action;

  @override
  State<_DiagnosticGutterButton> createState() =>
      _DiagnosticGutterButtonState();
}

class _DiagnosticGutterButtonState extends State<_DiagnosticGutterButton> {
  final _focus = FocusNode();

  @override
  void dispose() {
    _focus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => SizedBox(
    width: 48,
    height: 48,
    child: IconButton(
      focusNode: _focus,
      tooltip: AppLocalizations.of(context).editor_m_diagnostics,
      onPressed: () async {
        await widget.action();
        if (mounted) _focus.requestFocus();
      },
      icon: Icon(
        diagnosticIcon(widget.severity),
        color: diagnosticColor(widget.severity),
      ),
    ),
  );
}

class _CommentGutterButton extends StatefulWidget {
  const _CommentGutterButton({required this.action, required this.child});

  final Future<void> Function()? action;
  final Widget child;

  @override
  State<_CommentGutterButton> createState() => _CommentGutterButtonState();
}

class _CommentGutterButtonState extends State<_CommentGutterButton> {
  final _focus = FocusNode();

  @override
  void dispose() {
    _focus.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => InkWell(
    focusNode: _focus,
    onTap: widget.action == null
        ? null
        : () async {
            await widget.action?.call();
            if (mounted) _focus.requestFocus();
          },
    child: widget.child,
  );
}
