// ignore_for_file: deprecated_member_use
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:re_editor/re_editor.dart';

/// Git change kind for one line, as a gutter marker.
enum GitMark { added, modified, deleted }

/// Per-line gutter state owned by the app, not by re_editor.
class GutterModel extends ChangeNotifier {
  final Map<int, GitMark> git = <int, GitMark>{};
  final Set<int> breakpoints = <int>{};

  void toggleBreakpoint(int line) {
    if (!breakpoints.remove(line)) breakpoints.add(line);
    notifyListeners();
  }
}

/// Full-width background colour per line (diff added/removed, filler).
class LineBackgrounds extends ChangeNotifier {
  final Map<int, Color> colors = <int, Color>{};
}

/// Width of the custom gutter: line numbers plus a marker column. Fixed so
/// that pointer positions over the editor can be converted to field-local
/// coordinates without reaching into re_editor's private render objects.
const double kNumberWidth = 52;
const double kMarkerWidth = 18;
const double kGutterWidth = kNumberWidth + kMarkerWidth;

/// Keeps the [CodeIndicatorValueNotifier] that re_editor hands to the
/// indicator builder. It is the only public source of the visible lines'
/// paragraphs and their viewport offsets.
class ParagraphTap {
  CodeIndicatorValueNotifier? notifier;

  List<CodeLineRenderParagraph> get paragraphs =>
      notifier?.value?.paragraphs ?? const <CodeLineRenderParagraph>[];

  /// Maps a field-local point to a text position, like re_editor's private
  /// `calculateTextPosition`.
  CodeLinePosition? positionAt(Offset local) {
    for (final p in paragraphs) {
      if (p.inVerticalRange(local)) return p.getPosition(local - p.offset);
    }
    return null;
  }

  /// Field-local rectangles of `[start, end)` on [line], if visible.
  List<Rect> rectsFor(int line, int start, int end) {
    for (final p in paragraphs) {
      if (p.index == line) {
        return p
            .getRangeRects(TextRange(start: start, end: end))
            .map((r) => r.shift(p.offset))
            .toList();
      }
    }
    return const <Rect>[];
  }
}

/// Builds the indicator: line numbers, then a marker column for git changes
/// and breakpoints. Also captures the paragraph notifier into [tap].
CodeIndicatorBuilder gutterBuilder({
  required GutterModel gutter,
  required ParagraphTap tap,
  String Function(int)? lineLabel,
}) {
  return (context, editingController, chunkController, notifier) {
    tap.notifier = notifier;
    return SizedBox(
      width: kGutterWidth,
      child: Row(
        children: [
          SizedBox(
            width: kNumberWidth,
            // DefaultCodeLineNumber sizes itself to its digits and ignores a
            // tight width, so give it loose constraints and right-align it.
            child: Align(
              alignment: Alignment.topRight,
              child: DefaultCodeLineNumber(
                controller: editingController,
                notifier: notifier,
                customLineIndex2Text: lineLabel,
              ),
            ),
          ),
          SizedBox(
            width: kMarkerWidth,
            // A raw Listener, not a GestureDetector: re_editor's selection
            // gesture detector wraps the gutter too and wins the tap arena.
            child: Listener(
              behavior: HitTestBehavior.opaque,
              onPointerUp: (event) {
                final position = tap.positionAt(Offset(0, event.localPosition.dy));
                if (position != null) gutter.toggleBreakpoint(position.index);
              },
              child: CustomPaint(
                size: Size.infinite,
                painter: _MarkerPainter(notifier, gutter),
              ),
            ),
          ),
        ],
      ),
    );
  };
}

class _MarkerPainter extends CustomPainter {
  _MarkerPainter(this.notifier, this.gutter)
      : super(repaint: Listenable.merge([notifier, gutter]));

  final CodeIndicatorValueNotifier notifier;
  final GutterModel gutter;

  @override
  void paint(Canvas canvas, Size size) {
    final paragraphs = notifier.value?.paragraphs ?? const [];
    for (final p in paragraphs) {
      final mark = gutter.git[p.index];
      if (mark != null) {
        final paint = Paint()
          ..color = switch (mark) {
            GitMark.added => const Color(0xff2ea043),
            GitMark.modified => const Color(0xff1f6feb),
            GitMark.deleted => const Color(0xfff85149),
          };
        if (mark == GitMark.deleted) {
          final path = Path()
            ..moveTo(size.width - 6, p.top + p.height - 4)
            ..lineTo(size.width, p.top + p.height)
            ..lineTo(size.width - 6, p.top + p.height + 4)
            ..close();
          canvas.drawPath(path, paint);
        } else {
          canvas.drawRect(Rect.fromLTWH(size.width - 4, p.top, 3, p.height), paint);
        }
      }
      if (gutter.breakpoints.contains(p.index)) {
        canvas.drawCircle(
          Offset(7, p.top + p.height / 2),
          5,
          Paint()..color = const Color(0xffe5534b),
        );
      }
    }
  }

  @override
  bool shouldRepaint(covariant _MarkerPainter old) =>
      old.notifier != notifier || old.gutter != gutter;
}

/// Paints full-width line backgrounds under a transparent [CodeEditor].
class LineBackgroundLayer extends StatefulWidget {
  const LineBackgroundLayer({
    super.key,
    required this.tap,
    required this.backgrounds,
    required this.child,
    required this.color,
  });

  final ParagraphTap tap;
  final LineBackgrounds backgrounds;
  final Widget child;
  final Color color;

  @override
  State<LineBackgroundLayer> createState() => _LineBackgroundLayerState();
}

class _LineBackgroundLayerState extends State<LineBackgroundLayer> {
  late final _TapListenable repaint = _TapListenable(widget.tap, widget.backgrounds);

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        Positioned.fill(
          child: ColoredBox(
            color: widget.color,
            child: CustomPaint(
              painter: _BackgroundPainter(widget.tap, widget.backgrounds, repaint),
            ),
          ),
        ),
        widget.child,
      ],
    );
  }
}

class _BackgroundPainter extends CustomPainter {
  _BackgroundPainter(this.tap, this.backgrounds, Listenable repaint)
      : super(repaint: repaint);

  final ParagraphTap tap;
  final LineBackgrounds backgrounds;

  @override
  void paint(Canvas canvas, Size size) {
    for (final p in tap.paragraphs) {
      final color = backgrounds.colors[p.index];
      if (color == null) continue;
      canvas.drawRect(Rect.fromLTWH(0, p.top, size.width, p.height), Paint()..color = color);
    }
  }

  @override
  bool shouldRepaint(covariant _BackgroundPainter old) => true;
}

/// The notifier is only known after the first indicator build, so listen
/// lazily and forward its changes.
class _TapListenable extends ChangeNotifier {
  _TapListenable(this.tap, Listenable other) {
    other.addListener(notifyListeners);
    WidgetsBinding.instance.addPostFrameCallback((_) => _bind());
  }

  final ParagraphTap tap;

  void _bind() {
    final n = tap.notifier;
    if (n == null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _bind());
      return;
    }
    n.addListener(notifyListeners);
    notifyListeners();
  }
}

/// Keeps the vertical and horizontal offsets of two editors equal.
class ScrollSync {
  ScrollSync(this.a, this.b) {
    _link(a.verticalScroller, b.verticalScroller);
    _link(b.verticalScroller, a.verticalScroller);
    _link(a.horizontalScroller, b.horizontalScroller);
    _link(b.horizontalScroller, a.horizontalScroller);
  }

  final CodeScrollController a;
  final CodeScrollController b;
  bool _busy = false;

  void _link(ScrollController from, ScrollController to) {
    from.addListener(() {
      if (_busy || !from.hasClients || !to.hasClients) return;
      if ((to.offset - from.offset).abs() < 0.5) return;
      _busy = true;
      to.jumpTo(from.offset.clamp(0, to.position.maxScrollExtent));
      _busy = false;
    });
  }
}

/// A hover result: the pointer, the resolved position and the word rects.
class HoverInfo {
  const HoverInfo(this.pointer, this.position, this.word, this.rects);
  final Offset pointer;
  final CodeLinePosition position;
  final String word;
  final List<Rect> rects;
}

/// Wraps an editor and resolves mouse hover to a text position and word via
/// [ParagraphTap]. Shows a popup anchored under the hovered word.
class HoverLayer extends StatefulWidget {
  const HoverLayer({
    super.key,
    required this.tap,
    required this.controller,
    required this.child,
    this.onHover,
  });

  final ParagraphTap tap;
  final CodeLineEditingController controller;
  final Widget child;
  final ValueChanged<HoverInfo?>? onHover;

  @override
  State<HoverLayer> createState() => _HoverLayerState();
}

class _HoverLayerState extends State<HoverLayer> {
  HoverInfo? info;

  void _hover(PointerHoverEvent event) {
    final local = event.localPosition - const Offset(kGutterWidth, 0);
    final position = local.dx < 0 ? null : widget.tap.positionAt(local);
    HoverInfo? next;
    if (position != null && position.index < widget.controller.codeLines.length) {
      final text = widget.controller.codeLines[position.index].text;
      var start = position.offset;
      var end = position.offset;
      bool isWord(int i) => RegExp(r'[A-Za-z0-9_]').hasMatch(text[i]);
      while (start > 0 && isWord(start - 1)) {
        start--;
      }
      while (end < text.length && isWord(end)) {
        end++;
      }
      if (end > start) {
        next = HoverInfo(
          event.localPosition,
          position,
          text.substring(start, end),
          widget.tap.rectsFor(position.index, start, end),
        );
      }
    }
    setState(() => info = next);
    widget.onHover?.call(next);
  }

  @override
  Widget build(BuildContext context) {
    final current = info;
    return MouseRegion(
      onHover: _hover,
      onExit: (_) => setState(() => info = null),
      child: Stack(
        clipBehavior: Clip.none,
        children: [
          widget.child,
          if (current != null && current.rects.isNotEmpty) ...[
            Positioned.fromRect(
              rect: current.rects.first.shift(const Offset(kGutterWidth, 0)),
              child: IgnorePointer(
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    border: Border.all(color: const Color(0x88ffffff)),
                  ),
                ),
              ),
            ),
            Positioned(
              left: current.rects.first.left + kGutterWidth,
              top: current.rects.first.bottom + 4,
              child: IgnorePointer(
                child: Material(
                  color: const Color(0xff252830),
                  elevation: 6,
                  borderRadius: BorderRadius.circular(4),
                  child: Padding(
                    padding: const EdgeInsets.all(8),
                    child: Text(
                      'hover: ${current.word}\n'
                      'line ${current.position.index + 1}, col ${current.position.offset + 1}\n'
                      'fn ${current.word}(&mut self) -> Result<usize, Error>',
                      style: const TextStyle(
                        fontFamily: 'Menlo',
                        fontSize: 12,
                        color: Color(0xffd2d4d9),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ],
      ),
    );
  }
}
