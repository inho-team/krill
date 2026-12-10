import 'package:material_ui/material_ui.dart';

import '../../../theme/tokens.dart';
import '../../intel/inlay_hints.dart';
import '../../protocol.dart';
import 'editor_geometry.dart';

class InlayPainter extends CustomPainter {
  InlayPainter({
    required this.model,
    required this.geometry,
    required this.direction,
  }) : super(repaint: Listenable.merge([model, geometry.scroll]));

  final InlayHintsController model;
  final EditorGeometry geometry;
  final TextDirection direction;

  @override
  void paint(Canvas canvas, Size size) {
    final origin = geometry.bounds.topLeft;
    final visible = geometry.visibleLines;
    if (visible == null || model.byLine.isEmpty) return;
    canvas.save();
    canvas.clipRect(Offset.zero & size);
    for (final MapEntry(key: line, value: hints) in model.byLine.entries) {
      if (line < visible.first || line > visible.last) continue;
      final pos = Pos(line, 0);
      final rect = geometry.rangeRect(DocRange(pos, pos));
      final end = geometry.lineEndX(line);
      if (rect == null || end == null) continue;
      final x = end - origin.dx + 16;
      if (x >= size.width) continue;
      final label = hints.map((hint) => hint.label).join('  ');
      final painter = TextPainter(
        text: TextSpan(
          text: label,
          style: KrillType.editor.copyWith(color: KrillColors.textMuted),
        ),
        textDirection: direction,
        maxLines: 1,
        ellipsis: '…',
      )..layout(maxWidth: (size.width - x).clamp(0, size.width));
      painter.paint(canvas, Offset(x, rect.top - origin.dy));
      painter.dispose();
    }
    canvas.restore();
  }

  @override
  bool shouldRepaint(InlayPainter oldDelegate) =>
      oldDelegate.model != model ||
      oldDelegate.geometry != geometry ||
      oldDelegate.direction != direction;
}
