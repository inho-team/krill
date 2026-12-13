import 'dart:async';
import 'dart:io';

import 'package:device_info_plus/device_info_plus.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';

import '../inbox/inbox_screen.dart';
import '../l10n/app_localizations.dart';
import '../model/machine_state.dart';
import '../push/android_push.dart';
import '../push/push_service.dart';
import '../push/viewing.dart';
import '../src/rust/api/session.dart' show Session;
import '../wiki/share_intake.dart';
import '../wiki/wiki_add_sheet.dart' show WikiDraft;
import 'chat_screen.dart';
import 'first_connection.dart';
import 'fleet.dart';
import 'hosts_settings.dart';
import 'machine_management.dart';
import 'machines_store.dart';
import 'session_list.dart';
import 'terminal_screen.dart';
import 'terminal_settings.dart';

Future<Widget> createMobileHome({PushViewingObserver? viewing}) async {
  final directory = await getApplicationSupportDirectory();
  final store = MachinesStore.bridged(directory.path);
  final device = await _deviceModel();
  final push = await AndroidPush.initialize(directory);
  return MobileHome(
    store: store,
    deviceName: device,
    sessions: (context) => MobileSessions(
      store: store,
      deviceName: device,
      push: push,
      viewing: viewing,
    ),
  );
}

class MobileSessions extends StatefulWidget {
  const MobileSessions({
    super.key,
    required this.store,
    required this.deviceName,
    required this.push,
    this.viewing,
    this.createFleet,
  });

  final MachinesStore store;
  final String deviceName;
  final AndroidPush? push;
  final PushViewingObserver? viewing;
  final Fleet Function()? createFleet;

  @override
  State<MobileSessions> createState() => _MobileSessionsState();
}

class _MobileSessionsState extends State<MobileSessions> {
  late final Fleet _fleet =
      widget.createFleet?.call() ?? Fleet(store: widget.store);
  late final PhoneTextSize _textSize = PhoneTextSize(
    file: switch (widget.store.appDir) {
      final directory? => File('$directory/mobile_terminal_font'),
      null => null,
    },
  );
  late final AppLifecycleListener _lifecycle;
  final _pushConnections = <String, (Session, PushViewReporter?)>{};
  StreamSubscription<PushTap>? _notifications;
  TapTarget? _pendingTap;
  ShareIntake? _shareIntake;
  StreamSubscription<WikiDraft>? _shares;
  late Future<void> _fleetReady;
  Future<void> _shareQueue = Future.value();

  @override
  void initState() {
    super.initState();
    _lifecycle = AppLifecycleListener(
      onResume: _resumeFleet,
      onPause: _fleet.pause,
      onStateChange: (_) => _reportView(),
    );
    widget.viewing?.current.addListener(_reportView);
    if (widget.push != null || widget.viewing != null) {
      _fleet.addListener(_pushChanged);
    }
    if (widget.push case final push?) {
      _notifications = push.taps.listen(_notificationTap);
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        if (widget.store.machines.isNotEmpty) {
          unawaited(push.requestPermissionOnce());
        }
        if (push.takeInitialTap() case final tap?) {
          unawaited(_notificationTap(tap));
        }
      });
    }
    _resumeFleet();
    if (Platform.isAndroid) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _startShareIntake();
      });
    }
    unawaited(_textSize.load());
  }

  @override
  void dispose() {
    _lifecycle.dispose();
    widget.viewing?.current.removeListener(_reportView);
    unawaited(_notifications?.cancel());
    unawaited(_shares?.cancel());
    _shareIntake?.dispose();
    _fleet.removeListener(_pushChanged);
    for (final id in _pushConnections.keys) {
      widget.push?.service.disconnected(id);
    }
    _pushConnections.clear();
    _fleet.dispose();
    _textSize.dispose();
    super.dispose();
  }

  void _resumeFleet() {
    _fleetReady = _fleet.resume();
  }

  void _startShareIntake() {
    final intake = ShareIntake(() {
      if (mounted) showShareLimit(context);
    });
    _shareIntake = intake;
    // Reserve the first place in the queue for the launch intent.
    _shareQueue = intake
        .initial()
        .then((draft) async {
          if (draft != null) await _openShare(draft);
        })
        .catchError((Object error) {
          debugPrint('Unable to receive Android launch share: $error');
        });
    _shares = intake.drafts.listen((draft) {
      _shareQueue = _shareQueue.then((_) => _openShare(draft));
    });
  }

  Future<void> _openShare(WikiDraft draft) async {
    // A share can arrive while the app is resuming from the Android chooser.
    await WidgetsBinding.instance.endOfFrame;
    await _fleetReady;
    if (!mounted) return;
    final machine = _fleet.machines.values
        .where((machine) => machine.phase == ConnectionPhase.live)
        .firstOrNull;
    await showSharedWikiDraft(context, draft, machine?.rpc);
  }

  Future<void> _settings() => Navigator.of(context).push<void>(
    MaterialPageRoute(
      builder: (_) => TerminalSettings(
        fleet: _fleet,
        textSize: _textSize,
        onHosts: _hostSettings,
      ),
    ),
  );

  void _hostSettings() {
    unawaited(
      Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (context) => ListenableBuilder(
            listenable: _fleet,
            builder: (context, _) {
              final entry = _fleet.machines.entries
                  .where((entry) => entry.value.phase == ConnectionPhase.live)
                  .firstOrNull;
              if (entry == null) {
                final copy = AppLocalizations.of(context);
                return Scaffold(
                  appBar: AppBar(title: Text(copy.hosts_title)),
                  body: Center(child: Text(copy.inbox_offline)),
                );
              }
              return HostsSettings(
                key: ValueKey(entry.key),
                call: entry.value.call,
                events: entry.value.events,
                machineId: entry.key,
              );
            },
          ),
        ),
      ),
    );
  }

  void _pushChanged() {
    final service = widget.push?.service;
    final online = {
      for (final entry in _fleet.machines.entries)
        if (_fleet.online(entry.key) && entry.value.session != null)
          entry.key: entry.value,
    };
    _pushConnections.removeWhere((id, _) {
      if (online.containsKey(id)) return false;
      service?.disconnected(id);
      return true;
    });
    for (final entry in online.entries) {
      final id = entry.key;
      final session = entry.value.session!;
      if (identical(_pushConnections[id]?.$1, session)) continue;
      final rpc = entry.value.rpc;
      final reporter = widget.viewing == null
          ? null
          : PushViewReporter((screen) async {
              if (!identical(_pushConnections[id]?.$1, session) ||
                  !identical(entry.value.session, session)) {
                return;
              }
              await rpc((session) => session.pushView(screen: screen));
            });
      _pushConnections[id] = (session, reporter);
      unawaited(service?.connected(id, rpc).catchError((Object _) {}));
    }
    _reportView();
    _openPendingTap();
  }

  void _reportView() {
    final view =
        WidgetsBinding.instance.lifecycleState == AppLifecycleState.resumed
        ? widget.viewing?.current.value
        : null;
    for (final entry in _pushConnections.entries) {
      entry.value.$2?.update(view?.machine == entry.key ? view : null);
    }
  }

  Future<void> _notificationTap(PushTap tap) async {
    TapTarget? target;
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
    final machine = target.machine;
    if (widget.store[machine] == null) {
      _pendingTap = null;
      return;
    }
    final state = _fleet.machines[machine];
    if (target is SessionTarget &&
        state?.phase == ConnectionPhase.reconnecting) {
      _pendingTap = null;
      return;
    }
    if (!_fleet.online(machine)) return;
    _pendingTap = null;
    if (target is InboxTarget) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        Navigator.of(context).push<void>(
          MaterialPageRoute(
            builder: (_) => InboxScreen(fleet: _fleet, open: target),
          ),
        );
      });
      WidgetsBinding.instance.ensureVisualUpdate();
      return;
    }
    final SessionTarget(:term) = target as SessionTarget;
    final session = _fleet
        .sessions()
        .where((session) => session.key == (machine, term))
        .firstOrNull;
    final terminal = state?.terms[term];
    final destination =
        session ??
        (terminal == null
            ? null
            : SessionRef(machineId: machine, term: terminal));
    if (destination != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _openChat(destination);
      });
      WidgetsBinding.instance.ensureVisualUpdate();
    }
  }

  void _openChat(SessionRef session) {
    _fleet.markRead(session);
    final settings = RouteSettings(
      arguments: (
        machine: session.machineId,
        kind: 'terminal',
        id: session.term.id,
      ),
    );
    Navigator.of(context).push<void>(
      MaterialPageRoute(
        settings: settings,
        builder: (context) => ChatScreen(
          fleet: _fleet,
          session: session,
          onTerminal: () => Navigator.of(context).push<void>(
            MaterialPageRoute(
              settings: settings,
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
    if (Platform.isAndroid) {
      return ListenableBuilder(
        listenable: widget.store,
        builder: (context, _) => widget.store.machines.isEmpty
            ? FirstConnection(
                store: widget.store,
                deviceName: widget.deviceName,
                onPaired: () => unawaited(widget.push?.requestPermissionOnce()),
              )
            : _sessionList(),
      );
    }
    return _sessionList();
  }

  Widget _sessionList() {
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
      // Android keeps its share handler mounted on the first connection screen.
      if (Platform.isAndroid) return widget.sessions(context);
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
