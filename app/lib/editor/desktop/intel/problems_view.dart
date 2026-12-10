import 'package:material_ui/material_ui.dart';

import '../../../l10n/app_localizations.dart';
import '../../../theme/tokens.dart';
import '../../diagnostics.dart';
import '../../intel/intel_bridge.dart' as fx;
import '../../intel/markup_view.dart';
import '../../protocol.dart';
import 'diagnostic_gutter.dart';

class ProblemsView extends StatelessWidget {
  const ProblemsView({
    super.key,
    required this.diagnostics,
    required this.path,
    required this.onNavigate,
  });
  final EditorDiagnostics diagnostics;
  final String? path;
  final ValueChanged<Pos> onNavigate;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return ListenableBuilder(
      listenable: diagnostics,
      builder: (context, child) {
        final items = path == null
            ? const <fx.Diagnostic>[]
            : sortedDiagnostics(diagnostics.forPath(path!));
        if (items.isEmpty) {
          return Center(
            child: Text(l10n.editor_problems_empty, style: KrillType.uiMeta),
          );
        }
        return ListView.builder(
          itemCount: items.length,
          itemBuilder: (context, index) {
            final item = items[index];
            final pos = fx.fromFxPos(item.range.start);
            return InkWell(
              onTap: () => onNavigate(pos),
              child: Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: KrillSpace.rowX,
                  vertical: 6,
                ),
                child: Row(
                  spacing: KrillSpace.rowGap,
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    diagnosticGlyph(item.severity),
                    Expanded(child: Text(item.message)),
                    if (item.source case final source?)
                      Text(source, style: KrillType.uiMeta),
                    Text(
                      '${pos.line + 1}:${pos.character + 1}',
                      style: KrillType.uiMeta,
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );
  }
}
