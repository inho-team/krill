import 'dart:async';
import 'dart:io';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';

import '../l10n/app_localizations.dart';
import 'chat_screen.dart';
import 'first_connection.dart';
import 'fleet.dart';
import 'machine_management.dart';
import 'machines_store.dart';
import 'session_list.dart';
import 'terminal_screen.dart';

Future<Widget> createMobileHome() async {
  final directory = await getApplicationSupportDirectory();
  final store = MachinesStore.bridged(directory.path);
  final device = await _deviceModel();
  return MobileHome(
    store: store,
    deviceName: device,
    sessions: (context) => _MobileSessions(store: store, deviceName: device),
  );
}

class _MobileSessions extends StatefulWidget {
  const _MobileSessions({required this.store, required this.deviceName});

  final MachinesStore store;
  final String deviceName;

  @override
  State<_MobileSessions> createState() => _MobileSessionsState();
}

class _MobileSessionsState extends State<_MobileSessions> {
  late final Fleet _fleet = Fleet(store: widget.store);
  late final PhoneTextSize _textSize = PhoneTextSize(
    file: File('${widget.store.appDir!}/mobile_terminal_font'),
  );
  late final AppLifecycleListener _lifecycle;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(
      onResume: () => unawaited(_fleet.resume()),
      onPause: _fleet.pause,
    );
    unawaited(_fleet.resume());
    unawaited(_textSize.load());
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    _fleet.dispose();
    _textSize.dispose();
    super.dispose();
  }

  Future<void> _settings() {
    final copy = AppLocalizations.of(context);
    return Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) =>
            Scaffold(appBar: AppBar(title: MobileTitle(copy.m4_title))),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return SessionList(
      fleet: _fleet,
      onOpen: (session) => Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (context) => ChatScreen(
            fleet: _fleet,
            session: session,
            onTerminal: () => Navigator.of(context).push<void>(
              MaterialPageRoute(
                builder: (context) => TerminalScreen(
                  fleet: _fleet,
                  session: session,
                  textSize: _textSize,
                  onSettings: _settings,
                  onChat: () => Navigator.pop(context),
                ),
              ),
            ),
          ),
        ),
      ),
      onMachines: () => Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (_) => MachineManagement(
            store: widget.store,
            deviceName: widget.deviceName,
          ),
        ),
      ),
      onSettings: _settings,
    );
  }
}

Future<String> _deviceModel() async {
  final info = DeviceInfoPlugin();
  try {
    return Platform.isIOS
        ? (await info.iosInfo).modelName
        : (await info.androidInfo).model;
  } on Exception {
    return Platform.isIOS ? 'iPhone' : 'Android';
  }
}

class MobileHome extends StatefulWidget {
  const MobileHome({
    super.key,
    required this.store,
    required this.deviceName,
    required this.sessions,
  });

  final MachinesStore store;
  final String deviceName;
  final WidgetBuilder sessions;

  @override
  State<MobileHome> createState() => _MobileHomeState();
}

class _MobileHomeState extends State<MobileHome> {
  late Future<void> _loaded = widget.store.load();

  @override
  Widget build(BuildContext context) => FutureBuilder<void>(
    future: _loaded,
    builder: (context, snapshot) {
      if (snapshot.hasError) {
        final copy = AppLocalizations.of(context);
        return Scaffold(
          body: Center(
            child: TextButton(
              onPressed: () => setState(() => _loaded = widget.store.load()),
              child: Text(copy.common_retry),
            ),
          ),
        );
      }
      if (snapshot.connectionState != ConnectionState.done) {
        return const Scaffold(body: Center(child: CircularProgressIndicator()));
      }
      return ListenableBuilder(
        listenable: widget.store,
        builder: (context, child) => widget.store.machines.isEmpty
            ? FirstConnection(
                store: widget.store,
                deviceName: widget.deviceName,
              )
            : widget.sessions(context),
      );
    },
  );
}
