import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';

class SizeChip extends StatelessWidget {
  const SizeChip({
    super.key,
    required this.minutes,
    required this.ready,
    required this.onTap,
  });

  final int? minutes;
  final bool ready;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final value = minutes;
    final title = !ready
        ? copy.m3_chip_loading
        : value == null
        ? copy.m3_chip_keep
        : copy.m3_chip_restore(value);
    return Semantics(
      label: ready ? copy.m3_chip_a11y(title) : title,
      child: TextButton(onPressed: ready ? onTap : null, child: Text(title)),
    );
  }
}
