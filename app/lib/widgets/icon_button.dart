import 'package:material_ui/material_ui.dart';

import '../theme/tokens.dart';

class KrillIconButton extends StatelessWidget {
  const KrillIconButton({
    super.key,
    required this.icon,
    required this.label,
    this.onPressed,
    this.focusNode,
    this.selected = false,
  });

  final IconData icon;
  final String label;
  final VoidCallback? onPressed;
  final FocusNode? focusNode;
  final bool selected;

  @override
  Widget build(BuildContext context) => Tooltip(
    message: label,
    excludeFromSemantics: true,
    child: IconButton(
      focusNode: focusNode,
      onPressed: onPressed,
      iconSize: KrillSizes.icon,
      icon: Icon(icon, semanticLabel: label),
      style: ButtonStyle(
        padding: const WidgetStatePropertyAll(EdgeInsets.zero),
        minimumSize: const WidgetStatePropertyAll(
          Size.square(KrillSizes.control),
        ),
        maximumSize: const WidgetStatePropertyAll(
          Size.square(KrillSizes.control),
        ),
        tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        shape: const WidgetStatePropertyAll(
          RoundedRectangleBorder(
            borderRadius: BorderRadius.all(Radius.circular(KrillRadius.row)),
          ),
        ),
        foregroundColor: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.disabled)
              ? KrillColors.textDim
              : KrillColors.textMuted,
        ),
        backgroundColor: WidgetStatePropertyAll(
          selected ? KrillColors.overlaySelected : Colors.transparent,
        ),
        overlayColor: const WidgetStatePropertyAll(KrillColors.overlayHover),
        side: WidgetStateProperty.resolveWith(
          (states) => states.contains(WidgetState.focused)
              ? const BorderSide(color: KrillColors.focusRing)
              : BorderSide.none,
        ),
      ),
    ),
  );
}
