import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../theme/tokens.dart';

ButtonStyle scmButtonStyle(bool phone) => TextButton.styleFrom(
  minimumSize: Size.square(phone ? KrillSizes.touchMin : KrillSizes.pointerMin),
  padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
  visualDensity: VisualDensity.standard,
);

Future<bool> confirmScmAction(
  BuildContext context, {
  required String message,
  required String action,
}) async {
  final l10n = AppLocalizations.of(context);
  return await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          content: Text(message),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(l10n.d1_cancel),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(action),
            ),
          ],
        ),
      ) ??
      false;
}
