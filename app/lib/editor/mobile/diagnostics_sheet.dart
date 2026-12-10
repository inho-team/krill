import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../mobile/first_connection.dart';
import '../../theme/tokens.dart';
import '../diagnostics.dart';
import '../intel/intel_bridge.dart' show Diagnostic;

Color diagnosticColor(String severity) => switch (severity) {
  'error' => KrillColors.feedbackError,
  'warning' => KrillColors.feedbackWarning,
  _ => KrillColors.textMuted,
};

IconData diagnosticIcon(String severity) => switch (severity) {
  'error' => Icons.cancel_outlined,
  'warning' => Icons.warning_amber_rounded,
  _ => Icons.info_outline,
};

class MobileDiagnosticsChip extends StatefulWidget {
  const MobileDiagnosticsChip({
    super.key,
    required this.diagnostics,
    required this.path,
    required this.onLine,
  });

  final EditorDiagnostics diagnostics;
  final String path;
  final ValueChanged<int> onLine;

  @override
  State<MobileDiagnosticsChip> createState() => _MobileDiagnosticsChipState();
}

class _MobileDiagnosticsChipState extends State<MobileDiagnosticsChip> {
  final _focus = FocusNode();

  @override
  void dispose() {
    _focus.dispose();
    super.dispose();
  }

  Future<void> _open() async {
    final line = await showMobileDiagnostics(
      context,
      widget.diagnostics.forPath(widget.path),
    );
    if (!mounted) return;
    if (line != null) widget.onLine(line);
    _focus.requestFocus();
  }

  @override
  Widget build(BuildContext context) {
    final counts = widget.diagnostics.countsFor(widget.path);
    if (counts.errors == 0 && counts.warnings == 0) {
      return const SizedBox.shrink();
    }
    return TextButton(
      focusNode: _focus,
      onPressed: _open,
      style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
      child: Text(
        AppLocalizations.of(context)
            .editor_m_diag_chip(counts.errors, counts.warnings),
      ),
    );
  }
}

Future<int?> showMobileDiagnostics(
  BuildContext context,
  List<Diagnostic> diagnostics,
) => showModalBottomSheet<int>(
  context: context,
  useSafeArea: true,
  isScrollControlled: true,
  builder: (context) => FractionallySizedBox(
    heightFactor: .65,
    child: SafeArea(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.all(KrillSpace.mobileEdge),
            child: MobileTitle(
              AppLocalizations.of(context).editor_m_diagnostics,
            ),
          ),
          Expanded(
            child: ListView.builder(
              itemCount: diagnostics.length,
              itemBuilder: (context, index) {
                final item = diagnostics[index];
                final line = item.range.start.line + 1;
                final column = item.range.start.character + 1;
                return ListTile(
                  leading: Icon(
                    diagnosticIcon(item.severity),
                    color: diagnosticColor(item.severity),
                  ),
                  title: Text(
                    item.message,
                    maxLines: 3,
                    overflow: TextOverflow.ellipsis,
                  ),
                  subtitle: Text(['$line:$column', ?item.source].join(' · ')),
                  onTap: () => Navigator.pop(context, line),
                );
              },
            ),
          ),
        ],
      ),
    ),
  ),
);
