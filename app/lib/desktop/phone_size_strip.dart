import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../theme/tokens.dart';

class PhoneSizeStrip extends StatefulWidget {
  const PhoneSizeStrip({
    super.key,
    required this.mode,
    required this.onReclaim,
    required this.onRestoreAll,
  });

  final SizeMode mode;
  final Future<void> Function() onReclaim;
  final Future<void> Function() onRestoreAll;

  @override
  State<PhoneSizeStrip> createState() => _PhoneSizeStripState();
}

class _PhoneSizeStripState extends State<PhoneSizeStrip> {
  bool _busy = false;

  Future<void> _run(Future<void> Function() action) async {
    setState(() => _busy = true);
    try {
      await action();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final driving = widget.mode == SizeMode.phoneDriving;
    final buttonStyle = TextButton.styleFrom(
      minimumSize: const Size(0, KrillSizes.control),
      padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
      textStyle: KrillType.uiLabel,
    );
    return DecoratedBox(
      decoration: const BoxDecoration(
        color: KrillColors.surfaceRaised,
        border: Border(bottom: BorderSide(color: KrillColors.borderDefault)),
      ),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
        child: Wrap(
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: KrillSpace.rowGap,
          children: [
            const Icon(
              Icons.phone_iphone,
              size: KrillSizes.icon,
              color: KrillColors.textMuted,
            ),
            Text(
              driving ? l10n.d1_strip_driving_title : l10n.d1_strip_sized_title,
              style: KrillType.uiLabel,
            ),
            Tooltip(
              message: driving
                  ? l10n.d1_strip_take_back
                  : l10n.d1_strip_restore_desc,
              child: TextButton(
                style: buttonStyle,
                onPressed: _busy ? null : () => _run(widget.onReclaim),
                child: Text(
                  driving ? l10n.d1_strip_take_back : l10n.d1_strip_restore,
                ),
              ),
            ),
            if (!driving)
              Tooltip(
                message: l10n.d1_strip_restore_all_desc,
                child: TextButton(
                  style: buttonStyle,
                  onPressed: _busy ? null : () => _run(widget.onRestoreAll),
                  child: Text(l10n.d1_strip_restore_all),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
