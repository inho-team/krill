import 'package:material_ui/material_ui.dart';

import 'tokens.dart';

ThemeData krillTheme() {
  const colors = ColorScheme.dark(
    primary: KrillColors.accentBase,
    onPrimary: KrillColors.accentForeground,
    secondary: KrillColors.accentBase,
    surface: KrillColors.surfaceSheet,
    onSurface: KrillColors.textPrimary,
    onSurfaceVariant: KrillColors.textMuted,
    outline: KrillColors.borderControl,
    outlineVariant: KrillColors.borderDefault,
    error: KrillColors.feedbackError,
  );
  const inputBorder = OutlineInputBorder(
    borderRadius: BorderRadius.all(Radius.circular(KrillRadius.tab)),
    borderSide: BorderSide(color: KrillColors.borderControl),
  );
  return ThemeData(
    brightness: Brightness.dark,
    colorScheme: colors,
    scaffoldBackgroundColor: KrillColors.surfaceCanvas,
    canvasColor: KrillColors.surfaceCanvas,
    focusColor: KrillColors.focusRing,
    hoverColor: KrillColors.overlayHover,
    dividerColor: KrillColors.borderDefault,
    splashFactory: NoSplash.splashFactory,
    fontFamily: KrillType.uiFamily,
    fontFamilyFallback: KrillType.fallback,
    textTheme: const TextTheme(
      bodyMedium: KrillType.uiBody,
      bodySmall: KrillType.uiMeta,
      labelMedium: KrillType.uiLabel,
      titleMedium: KrillType.uiTitle,
    ),
    textSelectionTheme: const TextSelectionThemeData(
      cursorColor: KrillColors.accentBase,
      selectionColor: KrillColors.selectionTerminal,
    ),
    inputDecorationTheme: const InputDecorationThemeData(
      border: inputBorder,
      enabledBorder: inputBorder,
      focusedBorder: OutlineInputBorder(
        borderRadius: BorderRadius.all(Radius.circular(KrillRadius.tab)),
        borderSide: BorderSide(color: KrillColors.focusRing),
      ),
    ),
    dialogTheme: const DialogThemeData(
      backgroundColor: KrillColors.surfacePopover,
      surfaceTintColor: Colors.transparent,
    ),
  );
}
