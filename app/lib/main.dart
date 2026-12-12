import 'dart:io';

import 'package:flutter_rust_bridge/flutter_rust_bridge_for_generated.dart';
import 'package:material_ui/material_ui.dart';
import 'package:window_manager/window_manager.dart';

import 'desktop/machine_switcher.dart';
import 'l10n/app_localizations.dart';
import 'l10n/delegates.dart';
import 'mobile/mobile_home.dart';
import 'platform/window_chrome.dart';
import 'push/viewing.dart';
import 'src/rust/frb_generated.dart';
import 'theme/theme.dart';

Future<void> initializeBridge() {
  if (Platform.isIOS) {
    return RustLib.init(
      externalLibrary: ExternalLibrary.open(
        'rust_lib_krill.framework/rust_lib_krill',
      ),
    );
  }
  if (Platform.isWindows) {
    final executable = File(Platform.resolvedExecutable).parent.uri;
    return RustLib.init(
      externalLibrary: ExternalLibrary.open(
        executable.resolve('krill_bridge.dll').toFilePath(),
      ),
    );
  }
  if (!Platform.isMacOS) return RustLib.init();
  final contents = File(Platform.resolvedExecutable).parent.parent.path;
  return RustLib.init(
    externalLibrary: ExternalLibrary.open(
      '$contents/Frameworks/libkrill_bridge.dylib',
    ),
  );
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  if (Platform.isWindows) await initializeWindowsWindow();
  if (Platform.isMacOS) await windowManager.ensureInitialized();
  await initializeBridge();
  final viewing = Platform.isAndroid ? PushViewingObserver() : null;
  final home = Platform.isIOS || Platform.isAndroid
      ? await createMobileHome(viewing: viewing)
      : const DesktopHome(windowCloseGuard: true);
  runApp(KrillApp(home: home, viewing: viewing));
}

class KrillApp extends StatelessWidget {
  const KrillApp({super.key, this.home = const Scaffold(), this.viewing});

  final Widget home;
  final PushViewingObserver? viewing;

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'Krill',
    debugShowCheckedModeBanner: false,
    theme: krillTheme(),
    localizationsDelegates: appLocalizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    localeResolutionCallback: (locale, supported) =>
        locale?.languageCode == 'ko' ? const Locale('ko') : const Locale('en'),
    navigatorObservers: [?viewing],
    home: home,
  );
}
