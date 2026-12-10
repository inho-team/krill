import 'dart:async';

import 'package:flutter/foundation.dart' show ValueListenable;
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import '../../l10n/app_localizations.dart';
import '../../theme/tokens.dart';
import '../document.dart';
import '../protocol.dart';

enum GitMark { added, modified, deleted }

class GutterColumn {
  const GutterColumn({
    required this.id,
    required this.width,
    required this.build,
  });
  final String id;
  final double width;
  final Widget? Function(BuildContext context, int docLine) build;
}

class GutterModel extends ChangeNotifier {
  Map<int, GitMark> git = {};
  Set<int> commentLines = {};
  Map<int, BlameLine>? blame;
  void Function(int docLine)? onMarkTap, onAddComment;
  final List<GutterColumn> columns = [];

  void refresh() => notifyListeners();
}

CodeIndicatorBuilder editorIndicatorBuilder(
  EditorDocument doc,
  GutterModel? gutter, {
  List<GutterColumn> extra = const [],
}) =>
    (context, editing, chunks, notifier) => Row(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.only(right: KrillSpace.rowGap),
          child: DefaultCodeLineNumber(
            controller: editing,
            notifier: notifier,
            textStyle: KrillType.editor.copyWith(
              color: KrillEditorColors.lineNumber,
            ),
            focusedTextStyle: KrillType.editor.copyWith(
              color: KrillEditorColors.lineNumberActive,
            ),
          ),
        ),
        DefaultCodeChunkIndicator(
          width: KrillSizes.icon,
          controller: chunks,
          notifier: notifier,
        ),
        if (gutter != null)
          _ViewportGutter(
            doc: doc,
            gutter: gutter,
            extra: extra,
            notifier: notifier,
          ),
      ],
    );

class _ViewportGutter extends StatefulWidget {
  const _ViewportGutter({
    required this.doc,
    required this.gutter,
    required this.extra,
    required this.notifier,
  });

  final EditorDocument doc;
  final GutterModel gutter;
  final List<GutterColumn> extra;
  final ValueListenable<CodeIndicatorValue?> notifier;

  @override
  State<_ViewportGutter> createState() => _ViewportGutterState();
}

class _ViewportGutterState extends State<_ViewportGutter> {
  bool _scheduled = false;

  @override
  void initState() {
    super.initState();
    widget.notifier.addListener(_viewportChanged);
  }

  @override
  void didUpdateWidget(_ViewportGutter oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.notifier == widget.notifier) return;
    oldWidget.notifier.removeListener(_viewportChanged);
    widget.notifier.addListener(_viewportChanged);
  }

  void _viewportChanged() {
    // The editor reports paragraph positions during render layout.
    if (_scheduled) return;
    _scheduled = true;
    scheduleMicrotask(() {
      _scheduled = false;
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    widget.notifier.removeListener(_viewportChanged);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.gutter,
    builder: (context, _) {
      final gutter = widget.gutter;
      final doc = widget.doc;
      final extra = widget.extra;
      final value = widget.notifier.value;
      final columns = [
        GutterColumn(
          id: 'git',
          width: KrillEditorColors.gitDeletionSize,
          build: (context, line) => _mark(gutter, line),
        ),
        if (gutter.onAddComment != null)
          GutterColumn(
            id: 'comments',
            width: KrillSizes.pointerMin,
            build: (context, line) => _CommentMark(
              present: gutter.commentLines.contains(line),
              onTap: () => gutter.onAddComment?.call(line),
            ),
          ),
        ...gutter.columns,
        ...extra,
        if (gutter.blame != null)
          GutterColumn(
            id: 'blame',
            width: KrillSizes.tabTitleMax,
            build: (context, line) => Text(
              gutter.blame?[line]?.author ?? '',
              overflow: TextOverflow.ellipsis,
              style: KrillType.uiMeta,
            ),
          ),
      ];
      return Row(
        children: [
          for (final column in columns)
            SizedBox(
              width: column.width,
              height: double.infinity,
              child: ClipRect(
                child: Stack(
                  children: [
                    for (final paragraph
                        in value?.paragraphs ??
                            const <CodeLineRenderParagraph>[])
                      Positioned(
                        top: paragraph.top,
                        height: paragraph.preferredLineHeight,
                        left: 0,
                        right: 0,
                        child:
                            column.build(
                              context,
                              doc.docLineOf(paragraph.index),
                            ) ??
                            const SizedBox.shrink(),
                      ),
                  ],
                ),
              ),
            ),
        ],
      );
    },
  );
}

Widget? _mark(GutterModel gutter, int line) {
  final mark = gutter.git[line];
  final color = switch (mark) {
    GitMark.added => KrillEditorColors.gitAdded,
    GitMark.modified => KrillEditorColors.gitModified,
    GitMark.deleted => KrillEditorColors.gitDeleted,
    null => null,
  };
  if (color == null && gutter.onAddComment == null) return null;
  return GestureDetector(
    behavior: HitTestBehavior.opaque,
    onTap: () =>
        (color == null ? gutter.onAddComment : gutter.onMarkTap)?.call(line),
    onSecondaryTap: () => gutter.onAddComment?.call(line),
    child: color == null
        ? null
        : CustomPaint(painter: _GitPainter(color, mark!)),
  );
}

class _CommentMark extends StatefulWidget {
  const _CommentMark({required this.present, required this.onTap});
  final bool present;
  final VoidCallback onTap;

  @override
  State<_CommentMark> createState() => _CommentMarkState();
}

class _CommentMarkState extends State<_CommentMark> {
  bool _hover = false;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return MouseRegion(
      onEnter: (_) => setState(() => _hover = true),
      onExit: (_) => setState(() => _hover = false),
      child: Semantics(
        label: l10n.comment_add,
        button: true,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: widget.onTap,
          child: _hover || widget.present
              ? Icon(
                  widget.present ? Icons.chat_bubble_outline : Icons.add,
                  size: KrillSizes.icon,
                )
              : const SizedBox.expand(),
        ),
      ),
    );
  }
}

class _GitPainter extends CustomPainter {
  const _GitPainter(this.color, this.mark);
  final Color color;
  final GitMark mark;

  @override
  void paint(Canvas canvas, Size size) {
    final brush = Paint()..color = color;
    if (mark == GitMark.deleted) {
      final radius = KrillEditorColors.gitDeletionSize / 2;
      final center = size.height / 2;
      canvas.drawPath(
        Path()
          ..moveTo(0, center - radius)
          ..lineTo(radius * 2, center)
          ..lineTo(0, center + radius)
          ..close(),
        brush,
      );
    } else {
      canvas.drawRect(
        Rect.fromLTWH(0, 0, KrillEditorColors.gitMarkerWidth, size.height),
        brush,
      );
    }
  }

  @override
  bool shouldRepaint(_GitPainter oldDelegate) =>
      oldDelegate.color != color || oldDelegate.mark != mark;
}
