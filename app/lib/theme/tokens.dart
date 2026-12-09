import 'dart:ui' show Color, FontFeature, FontWeight;

import 'package:flutter/painting.dart' show TextStyle;

abstract final class KrillColors {
  static const accentBase = Color(0xff96b2d7);
  static const accentForeground = Color(0xff17191d);
  static const borderControl = Color(0xff78797c);
  static const borderDefault = Color(0x18ffffff);
  static const borderInput = Color(0x24ffffff);
  static const brandCoral = Color(0xfff07455);
  static const feedbackError = Color(0xffdc8c95);
  static const feedbackWarning = Color(0xffd8be87);
  static const focusRing = Color(0xffaeaeb0);
  static const overlayHover = Color(0x0effffff);
  static const overlaySelected = Color(0x17ffffff);
  static const selectionTerminal = Color(0xff394454);
  static const statusBlocked = Color(0xfff0705f);
  static const statusBlockedChip = Color(0x26f0705f);
  static const statusDone = Color(0xff76a8ff);
  static const statusIdle = Color(0xff696a6d);
  static const statusWorking = Color(0xffe5c07b);
  static const surfaceCanvas = Color(0xff131518);
  static const surfaceChrome = Color(0xff101114);
  static const surfacePopover = Color(0xff25272b);
  static const surfaceRaised = Color(0xff2c2e31);
  static const surfaceSheet = Color(0xff17191d);
  static const textDim = Color(0xff696a6d);
  static const textMuted = Color(0xff98999b);
  static const textPrimary = Color(0xffeeeeef);
  static const textTerminal = Color(0xffd2d4d9);
}

abstract final class KrillSizes {
  static const barTop = 46.0;
  static const control = 28.0;
  static const mobileRow = 64.0;
  static const palette = 620.0;
  static const panelSide = 368.0;
  static const panelMin = 280.0;
  static const panelMax = 900.0;
  static const railMacos = 76.0;
  static const railWindows = 44.0;
  static const rowList = 30.0;
  static const rowMenu = 32.0;
  static const sidebar = 268.0;
  static const sidebarMin = 44.0;
  static const sidebarMax = 480.0;
  static const sidebarRailThreshold = 160.0;
  static const desktopNarrow = 800.0;
  static const tab = 35.0;
  static const tabTitleMax = 170.0;
  static const toast = 340.0;
  static const touchMin = 48.0;
  static const pointerMin = 24.0;
  static const border = 1.0;
  static const icon = 15.0;
  static const statusSlot = 14.0;
  static const statusChip = 18.0;
  static const statusDot = 7.0;
  static const statusRing = 12.0;
  static const statusStroke = 1.5;
  static const paletteVisibleRows = 10;
  static const paneInactiveOpacity = 0.85;
}

abstract final class KrillRadius {
  static const chip = 5.0;
  static const mobileSurface = 12.0;
  static const row = 7.0;
  static const sheet = 11.0;
  static const tab = 9.0;
}

abstract final class KrillSpace {
  static const mobileEdge = 16.0;
  static const paneGap = 8.0;
  static const rowGap = 7.0;
  static const rowX = 8.0;
  static const sheetInset = 8.0;
  static const toastInset = 16.0;
  static const paletteTop = 60.0;
  static const fileIndent = 12.0;
}

abstract final class KrillMotion {
  static const spinnerPeriod = Duration(milliseconds: 900);
  static const toastDuration = Duration(seconds: 5);
  static const errorToastDuration = Duration(seconds: 8);
}

abstract final class KrillType {
  static const uiFamily = 'Geist';
  static const hangulFamily = 'Pretendard';
  static const terminalFamily = 'JetBrains Mono';
  static const fallback = [hangulFamily];
  static const tabular = [FontFeature.tabularFigures()];

  static const uiBody = TextStyle(
    fontFamily: uiFamily,
    fontFamilyFallback: fallback,
    fontFeatures: tabular,
    fontSize: 13,
    fontWeight: FontWeight.w400,
    height: 1.4,
    color: KrillColors.textPrimary,
  );
  static const uiLabel = TextStyle(
    fontFamily: uiFamily,
    fontFamilyFallback: fallback,
    fontFeatures: tabular,
    fontSize: 12.5,
    fontWeight: FontWeight.w400,
    height: 1.3,
    color: KrillColors.textPrimary,
  );
  static const uiMeta = TextStyle(
    fontFamily: uiFamily,
    fontFamilyFallback: fallback,
    fontFeatures: tabular,
    fontSize: 11.5,
    fontWeight: FontWeight.w500,
    height: 1.3,
    color: KrillColors.textMuted,
  );
  static const uiChip = TextStyle(
    fontFamily: uiFamily,
    fontFamilyFallback: fallback,
    fontFeatures: tabular,
    fontSize: 10.5,
    fontWeight: FontWeight.w600,
    height: 1.2,
    color: KrillColors.textPrimary,
  );
  static const uiTitle = TextStyle(
    fontFamily: uiFamily,
    fontFamilyFallback: fallback,
    fontFeatures: tabular,
    fontSize: 16,
    fontWeight: FontWeight.w600,
    height: 1.3,
    color: KrillColors.textPrimary,
  );
  static const terminal = TextStyle(
    fontFamily: terminalFamily,
    fontFamilyFallback: fallback,
    fontFeatures: tabular,
    fontSize: 14,
    fontWeight: FontWeight.w500,
    height: 1,
    color: KrillColors.textTerminal,
  );
  static const mobileBody = TextStyle(
    fontFamily: uiFamily,
    fontFamilyFallback: fallback,
    fontFeatures: tabular,
    fontSize: 15,
    fontWeight: FontWeight.w400,
    height: 1.45,
    color: KrillColors.textPrimary,
  );
  static const mobileMeta = TextStyle(
    fontFamily: uiFamily,
    fontFamilyFallback: fallback,
    fontFeatures: tabular,
    fontSize: 13,
    fontWeight: FontWeight.w400,
    height: 1.35,
    color: KrillColors.textMuted,
  );
  static const mobileTerminal = TextStyle(
    fontFamily: terminalFamily,
    fontFamilyFallback: fallback,
    fontFeatures: tabular,
    fontSize: 13,
    fontWeight: FontWeight.w500,
    height: 1,
    color: KrillColors.textTerminal,
  );
  static const hangulUi = TextStyle(
    fontFamily: hangulFamily,
    fontFeatures: tabular,
  );
}
