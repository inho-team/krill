import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';
import 'package:window_manager/window_manager.dart';

import '../l10n/app_localizations.dart';
import '../theme/tokens.dart';
import '../widgets/icon_button.dart';

enum DesktopPlatform { macos, windows }

DesktopPlatform currentDesktopPlatform() =>
    defaultTargetPlatform == TargetPlatform.windows
    ? DesktopPlatform.windows
    : DesktopPlatform.macos;

Future<void> initializeWindowsWindow() async {
  await windowManager.ensureInitialized();
  await windowManager.waitUntilReadyToShow(
    const WindowOptions(
      minimumSize: Size(720, 480),
      titleBarStyle: TitleBarStyle.hidden,
    ),
  );
}

class WindowChrome extends StatelessWidget {
  const WindowChrome({super.key});

  @override
  Widget build(BuildContext context) => switch (currentDesktopPlatform()) {
    // AppKit draws the traffic lights over the leading part of the sidebar.
    DesktopPlatform.macos => const SizedBox(
      width: KrillSizes.railMacos,
      height: KrillSizes.barTop,
    ),
    DesktopPlatform.windows => const _WindowsCaption(),
  };
}

class _WindowsCaption extends StatefulWidget {
  const _WindowsCaption();

  @override
  State<_WindowsCaption> createState() => _WindowsCaptionState();
}

class _WindowsCaptionState extends State<_WindowsCaption> with WindowListener {
  bool _maximized = false;

  @override
  void initState() {
    super.initState();
    windowManager.addListener(this);
    unawaited(_readMaximized());
  }

  Future<void> _readMaximized() async {
    final maximized = await windowManager.isMaximized();
    if (mounted && maximized != _maximized) {
      setState(() => _maximized = maximized);
    }
  }

  @override
  void onWindowMaximize() => setState(() => _maximized = true);

  @override
  void onWindowUnmaximize() => setState(() => _maximized = false);

  @override
  void dispose() {
    windowManager.removeListener(this);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        KrillIconButton(
          icon: Icons.remove,
          label: l10n.window_minimize,
          onPressed: windowManager.minimize,
        ),
        KrillIconButton(
          icon: _maximized ? Icons.filter_none : Icons.crop_square,
          label: _maximized ? l10n.window_restore : l10n.window_maximize,
          onPressed: _maximized
              ? windowManager.unmaximize
              : windowManager.maximize,
        ),
        KrillIconButton(
          icon: Icons.close,
          label: l10n.window_close,
          onPressed: windowManager.close,
        ),
      ],
    );
  }
}
