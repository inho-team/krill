import 'dart:async';
import 'dart:io';

import 'package:flutter_rust_bridge/flutter_rust_bridge.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/machine_state.dart';
import '../src/rust/api/machines.dart' as bridge;
import '../src/rust/api/session.dart' as bridge;
import '../theme/tokens.dart';
import 'shell.dart';

class DesktopHome extends StatefulWidget {
  const DesktopHome({super.key});

  @override
  State<DesktopHome> createState() => _DesktopHomeState();
}

class _DesktopHomeState extends State<DesktopHome> {
  static const _local = bridge.MachineInfo(
    id: 'local',
    name: 'this_computer',
    kind: bridge.MachineKind.local,
    addresses: [],
  );

  late final String _appDir = _dataDirectory();
  List<bridge.MachineInfo> _machines = const [_local];
  bridge.MachineInfo _active = _local;
  late MachineState _machine;

  @override
  void initState() {
    super.initState();
    _machine = _stateFor(_active);
    unawaited(_machine.start());
    unawaited(_loadMachines());
  }

  MachineState _stateFor(bridge.MachineInfo info) => MachineState(
    open: () => bridge.connect(
      appDir: _appDir,
      machineId: info.id,
      daemonExe: Platform.environment['KRILL_DAEMON_EXE'],
    ),
  );

  Future<void> _loadMachines() async {
    try {
      final machines = await bridge.machines(appDir: _appDir);
      if (mounted) setState(() => _machines = machines);
    } on Exception {
      if (mounted) _error();
    }
  }

  void _select(bridge.MachineInfo info) {
    if (info.id == _active.id) return;
    final old = _machine;
    setState(() {
      _machine = _stateFor(info);
      _active = info;
    });
    WidgetsBinding.instance.addPostFrameCallback((_) => old.dispose());
    unawaited(_machine.start());
  }

  Future<void> _addMachine() async {
    final result = await showDialog<(String, String)>(
      context: context,
      animationStyle: AnimationStyle.noAnimation,
      builder: (_) => const _PairingDialog(),
    );
    if (result == null || !mounted) return;
    try {
      final info = await bridge.addMachine(
        appDir: _appDir,
        pairUri: result.$1,
        name: result.$2,
        deviceName: Platform.localHostname,
      );
      if (!mounted) return;
      setState(() => _machines = [..._machines, info]);
      _select(info);
    } on AnyhowException catch (error) {
      if (mounted) {
        _error(
          registeredWithoutStorage:
              error.message.split('\n').first.trim() ==
              'pairing_registered_local_store_failed',
        );
      }
    } on Exception {
      if (mounted) _error();
    }
  }

  Future<void> _manage() async {
    final id = await showDialog<String>(
      context: context,
      animationStyle: AnimationStyle.noAnimation,
      builder: (context) {
        final l10n = AppLocalizations.of(context);
        return SimpleDialog(
          title: Text(l10n.d1_machine_manage),
          children: [
            for (final info in _machines.where(
              (info) => info.kind == bridge.MachineKind.remote,
            ))
              SimpleDialogOption(
                onPressed: () => Navigator.pop(context, info.id),
                child: Text(l10n.d1_machine_forget(info.name)),
              ),
            SimpleDialogOption(
              onPressed: () => Navigator.pop(context),
              child: Text(l10n.common_close),
            ),
          ],
        );
      },
    );
    if (id == null || !mounted) return;
    try {
      await bridge.removeMachine(appDir: _appDir, id: id);
      if (!mounted) return;
      if (_active.id == id) _select(_local);
      setState(
        () => _machines = _machines.where((info) => info.id != id).toList(),
      );
    } on Exception {
      if (mounted) _error();
    }
  }

  void _error({bool registeredWithoutStorage = false}) => unawaited(
    showDialog<void>(
      context: context,
      animationStyle: AnimationStyle.noAnimation,
      builder: (context) {
        final l10n = AppLocalizations.of(context);
        return AlertDialog(
          content: Text(
            registeredWithoutStorage
                ? l10n.d1_machine_pair_storage_failed
                : l10n.d1_machine_pair_failed,
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context),
              child: Text(l10n.common_close),
            ),
          ],
        );
      },
    ),
  );

  @override
  void dispose() {
    _machine.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => DesktopShell(
    key: ValueKey(_active.id),
    machine: _machine,
    local: _active.kind == bridge.MachineKind.local,
    footer: (compact) => MachineSwitcher(
      machines: _machines,
      active: _active,
      compact: compact,
      phase: _machine.phase,
      onSelect: _select,
      onAdd: _addMachine,
      onManage: _manage,
    ),
  );
}

class MachineSwitcher extends StatelessWidget {
  const MachineSwitcher({
    super.key,
    required this.machines,
    required this.active,
    required this.phase,
    required this.onSelect,
    required this.onAdd,
    required this.onManage,
    this.compact = false,
  });

  final List<bridge.MachineInfo> machines;
  final bridge.MachineInfo active;
  final ConnectionPhase phase;
  final ValueChanged<bridge.MachineInfo> onSelect;
  final VoidCallback onAdd;
  final VoidCallback onManage;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    String name(bridge.MachineInfo machine) =>
        machine.kind == bridge.MachineKind.local
        ? l10n.d1_machine_this
        : machine.name;
    final disconnected = phase == ConnectionPhase.reconnecting;
    return PopupMenuButton<String>(
      tooltip: disconnected
          ? l10n.d1_machine_error_a11y(name(active))
          : name(active),
      position: PopupMenuPosition.over,
      popUpAnimationStyle: AnimationStyle.noAnimation,
      color: KrillColors.surfacePopover,
      onSelected: (value) {
        if (value == 'add') {
          onAdd();
        } else if (value == 'manage') {
          onManage();
        } else {
          onSelect(machines.firstWhere((machine) => machine.id == value));
        }
      },
      itemBuilder: (context) => [
        for (final machine in machines)
          CheckedPopupMenuItem(
            value: machine.id,
            checked: machine.id == active.id,
            child: Text(name(machine)),
          ),
        const PopupMenuDivider(),
        PopupMenuItem(value: 'add', child: Text(l10n.d1_machine_add)),
        PopupMenuItem(value: 'manage', child: Text(l10n.d1_machine_manage)),
      ],
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
        child: Row(
          mainAxisAlignment: compact
              ? MainAxisAlignment.center
              : MainAxisAlignment.start,
          spacing: KrillSpace.rowGap,
          children: [
            Icon(
              disconnected ? Icons.warning_amber : Icons.computer,
              size: KrillSizes.icon,
              color: disconnected
                  ? KrillColors.feedbackWarning
                  : KrillColors.textMuted,
            ),
            if (!compact) ...[
              Expanded(
                child: Text(
                  name(active),
                  style: KrillType.uiLabel,
                  overflow: TextOverflow.ellipsis,
                ),
              ),
              const Icon(
                Icons.expand_more,
                size: KrillSizes.icon,
                color: KrillColors.textMuted,
              ),
            ],
          ],
        ),
      ),
    );
  }
}

class _PairingDialog extends StatefulWidget {
  const _PairingDialog();

  @override
  State<_PairingDialog> createState() => _PairingDialogState();
}

class _PairingDialogState extends State<_PairingDialog> {
  final _uri = TextEditingController();
  final _name = TextEditingController();

  @override
  void dispose() {
    _uri.dispose();
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(l10n.d1_machine_add),
      content: SizedBox(
        width: KrillSizes.panelSide,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          spacing: KrillSpace.paneGap,
          children: [
            TextField(
              controller: _uri,
              autofocus: true,
              autocorrect: false,
              enableSuggestions: false,
              decoration: InputDecoration(labelText: l10n.d1_machine_pair_uri),
              onChanged: (_) => setState(() {}),
            ),
            TextField(
              controller: _name,
              decoration: InputDecoration(labelText: l10n.d1_machine_name),
              onChanged: (_) => setState(() {}),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.common_close),
        ),
        FilledButton(
          onPressed: _uri.text.trim().isEmpty || _name.text.trim().isEmpty
              ? null
              : () => Navigator.pop(context, (
                  _uri.text.trim(),
                  _name.text.trim(),
                )),
          child: Text(l10n.d1_machine_add),
        ),
      ],
    );
  }
}

String _dataDirectory() {
  final override = Platform.environment['KRILL_APP_DIR'];
  if (override != null && override.isNotEmpty) return override;
  final home = Platform.environment['HOME'] ?? Directory.current.path;
  if (Platform.isMacOS) {
    return '$home/Library/Application Support/dev.krill.app';
  }
  return '${Platform.environment['APPDATA'] ?? home}/krill';
}
