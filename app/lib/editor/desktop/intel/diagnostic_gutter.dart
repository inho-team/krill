import 'package:material_ui/material_ui.dart';

import '../../diagnostics.dart';
import '../../intel/intel_bridge.dart' as fx;
import '../../intel/intel_document.dart';
import '../../intel/markup_view.dart';
import '../../protocol.dart';
import '../gutter.dart';
import 'editor_geometry.dart';
import 'popup_layer.dart';

int diagnosticSeverity(String severity) => switch (severity) {
  'error' => 0,
  'warning' => 1,
  'information' => 2,
  _ => 3,
};

List<fx.Diagnostic> sortedDiagnostics(Iterable<fx.Diagnostic> values) =>
    values.toList()..sort((a, b) {
      final severity = diagnosticSeverity(a.severity)
          .compareTo(diagnosticSeverity(b.severity));
      if (severity != 0) return severity;
      final line = a.range.start.line.compareTo(b.range.start.line);
      return line == 0
          ? a.range.start.character.compareTo(b.range.start.character)
          : line;
    });

GutterColumn diagnosticGutterColumn(
  EditorDiagnostics diagnostics,
  IntelDocument doc,
  PopupLayer popups, {
  required EditorGeometry geometry,
  required void Function(Pos) reveal,
}) => GutterColumn(
  id: 'diagnostics',
  width: 16,
  build: (context, line) {
    return ListenableBuilder(
      listenable: diagnostics,
      builder: (context, child) {
        final items = sortedDiagnostics(
          diagnostics
              .forPath(doc.path)
              .where(
                (diagnostic) =>
                    diagnostic.range.start.line <= line &&
                    diagnostic.range.end.line >= line,
              ),
        );
        final highest = items.firstOrNull;
        if (highest == null || diagnosticSeverity(highest.severity) > 1) {
          return const SizedBox.shrink();
        }
        final at = fx.fromFxPos(highest.range.start);
        return MouseRegion(
          onEnter: (_) {
            final column = Pos(line, 0);
            final anchor = geometry.rangeRect(DocRange(column, column));
            if (anchor == null) return;
            popups.show(
              'menu',
              anchor,
              MarkupView(
                blocks: [
                  for (final item in items)
                    DiagnosticMarkup(item.severity, item.message),
                ],
              ),
            );
          },
          onExit: (_) => popups.hide('menu'),
          child: Semantics(
            button: true,
            label: highest.message,
            child: GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => reveal(at),
              child: Center(child: diagnosticGlyph(highest.severity)),
            ),
          ),
        );
      },
    );
  },
);
