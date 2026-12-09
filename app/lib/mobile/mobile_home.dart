import 'dart:io';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';

import '../l10n/app_localizations.dart';
import 'first_connection.dart';
import 'machine_management.dart';
import 'machines_store.dart';

Future<Widget> createMobileHome() async {
  final directory = await getApplicationSupportDirectory();
  final store = MachinesStore.bridged(directory.path);
  final device = await _deviceModel();
  return MobileHome(
    store: store,
    deviceName: device,
    sessions: (context) => MachineManagement(store: store, deviceName: device),
  );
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
