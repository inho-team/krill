import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../theme/tokens.dart';
import '../document.dart';

class LeaseBanner extends StatelessWidget {
  const LeaseBanner({super.key, required this.doc, required this.onTakeLease});

  final EditorDocument doc;
  final VoidCallback onTakeLease;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final tooLarge = doc.readOnlyReason == ReadOnlyReason.tooLarge;
    final holder = doc.leaseHolder;
    return ColoredBox(
      color: KrillColors.surfaceRaised,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
        child: Row(
          children: [
            const Icon(Icons.visibility_outlined, size: KrillSizes.icon),
            const SizedBox(width: KrillSpace.rowGap),
            Expanded(
              child: Text(
                tooLarge
                    ? l10n.editor_readonly_large
                    : holder == null
                    ? l10n.editor_no_lease
                    : l10n.editor_leased_by(holder.device),
              ),
            ),
            if (!tooLarge)
              TextButton(
                onPressed: onTakeLease,
                child: Text(l10n.editor_take_lease),
              ),
          ],
        ),
      ),
    );
  }
}
