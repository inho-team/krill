import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../theme/tokens.dart';
import '../document.dart';

class EditorBanner extends StatelessWidget {
  const EditorBanner(this.label, {super.key, this.action});

  final String label;
  final Widget? action;

  @override
  Widget build(BuildContext context) => ColoredBox(
    color: KrillColors.surfaceRaised,
    child: Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: KrillSpace.mobileEdge,
        vertical: 8,
      ),
      child: Row(
        children: [
          Expanded(
            child: Semantics(
              liveRegion: true,
              child: Text(label, style: KrillType.mobileMeta),
            ),
          ),
          ?action,
        ],
      ),
    ),
  );
}

class LeaseBanner extends StatelessWidget {
  const LeaseBanner({super.key, required this.document, this.onTakeover});

  final EditorDocument document;
  final VoidCallback? onTakeover;

  @override
  Widget build(BuildContext context) {
    final holder = document.leaseHolder;
    if (holder == null || document.leasedByMe) return const SizedBox.shrink();
    final copy = AppLocalizations.of(context);
    return EditorBanner(
      copy.editor_m_lease_other(holder.device),
      action: onTakeover == null
          ? null
          : TextButton(
              style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
              onPressed: onTakeover,
              child: Text(copy.editor_m_edit_here),
            ),
    );
  }
}
