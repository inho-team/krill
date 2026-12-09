import 'dart:async';
import 'dart:io';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';

import '../l10n/app_localizations.dart';
import '../model/machine_state.dart';
import '../push/android_push.dart';
import '../push/push_service.dart';
import '../src/rust/api/session.dart' show Session;
import 'chat_screen.dart';
import 'first_connection.dart';
import 'fleet.dart';
import 'machine_management.dart';
import 'machines_store.dart';
import 'session_list.dart';
import 'terminal_screen.dart';
import 'terminal_settings.dart';

Future<Widget> createMobileHome() async {
  final directory = await getApplicationSupportDirectory();
  final store = MachinesStore.bridged(directory.path);
  final device = await _deviceModel();
  final push = await AndroidPush.initialize(directory);
  return MobileHome(
    store: store,
    deviceName: device,
    sessions: (context) =>
        _MobileSessions(store: store, deviceName: device, push: push),
  );
}

class _MobileSessions extends StatefulWidget {
  const _MobileSessions({
    required this.store,
    required this.deviceName,
    required this.push,
  });

  final MachinesStore store;
  final String deviceName;
  final AndroidPush? push;

  @override
  State<_MobileSessions> createState() => _MobileSessionsState();
}

class _MobileSessionsState extends State<_MobileSessions> {
  late final Fleet _fleet = Fleet(store: widget.store);
  late final PhoneTextSize _textSize = PhoneTextSize(
    file: File('${widget.store.appDir!}/mobile_terminal_font'),
  );
  late final AppLifecycleListener _lifecycle;
  final _registeredConnections = <String, Session>{};
  StreamSubscription<PushTap>? _notifications;
  SessionKey? _pendingTap;

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(
      onResume: () => unawaited(_fleet.resume()),
      onPause: _fleet.pause,
    );
    if (widget.push case final push?) {
      _fleet.addListener(_pushChanged);
      _notifications = push.taps.listen(_notificationTap);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        unawaited(push.requestPermissionOnce());
        if (push.takeInitialTap() case final tap?) {
          unawaited(_notificationTap(tap));
        }
      });
    }
    unawaited(_fleet.resume());
    unawaited(_textSize.load());
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    unawaited(_notifications?.cancel());
    _fleet.removeListener(_pushChanged);
    for (final id in _registeredConnections.keys) {
      widget.push?.service.disconnected(id);
    }
    _fleet.dispose();
    _textSize.dispose();
    super.dispose();
  }

  Future<void> _settings() => Navigator.of(context).push<void>(
    MaterialPageRoute(
      builder: (_) => TerminalSettings(fleet: _fleet, textSize: _textSize),
    ),
  );

  void _pushChanged() {
    final service = widget.push?.service;
    if (service == null) return;
    final online = {
      for (final entry in _fleet.machines.entries)
        if (_fleet.online(entry.key) && entry.value.session != null)
          entry.key: entry.value,
    };
    for (final id in _registeredConnections.keys.toList()) {
      if (!online.containsKey(id)) {
        service.disconnected(id);
        _registeredConnections.remove(id);
      }
    }
    for (final entry in online.entries) {
      final session = entry.value.session!;
      if (identical(_registeredConnections[entry.key], session)) continue;
      _registeredConnections[entry.key] = session;
      unawaited(
        service
            .connected(entry.key, entry.value.call)
            .catchError((Object _) {}),
      );
    }
    _openPendingTap();
  }

  Future<void> _notificationTap(PushTap tap) async {
    SessionKey? target;
    try {
      target = await widget.push?.service.tapTarget(tap);
    } catch (_) {
      // A missing registration has the same destination as an unknown daemon.
    }
    if (!mounted) return;
    Navigator.of(context).popUntil((route) => route.isFirst);
    _pendingTap = target;
    _openPendingTap();
  }

  void _openPendingTap() {
    final target = _pendingTap;
    if (target == null) return;
    final (machine, terminal) = target;
    if (widget.store[machine] == null) {
      _pendingTap = null;
      return;
    }
    final state = _fleet.machines[machine];
    if (state?.phase == ConnectionPhase.reconnecting) {
      _pendingTap = null;
      return;
    }
    if (!_fleet.online(machine)) return;
    _pendingTap = null;
    final session = _fleet
        .sessions()
        .where((session) => session.key == target)
        .firstOrNull;
    final term = state?.terms[terminal];
    final destination =
        session ??
        (term == null ? null : SessionRef(machineId: machine, term: term));
    if (destination != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _openChat(destination);
      });
      WidgetsBinding.instance.ensureVisualUpdate();
    }
  }

  void _openChat(SessionRef session) {
    _fleet.markRead(session);
    Navigator.of(context).push<void>(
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
    );
  }

  @override
  Widget build(BuildContext context) {
    return SessionList(
      fleet: _fleet,
      onOpen: _openChat,
      onMachines: () => Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (_) => MachineManagement(
            store: widget.store,
            deviceName: widget.deviceName,
            beforeRemove: widget.push?.service.removeMachine,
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
