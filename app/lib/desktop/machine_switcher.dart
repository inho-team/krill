import 'dart:async';
import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:window_manager/window_manager.dart';

import '../editor/desktop/editor_tabs.dart';
import '../editor/desktop/path_links.dart';
import '../editor/document.dart';
import '../l10n/app_localizations.dart';
import '../model/machine_state.dart';
import '../platform/window_chrome.dart';
import '../src/rust/api/machines.dart' as bridge;
import '../src/rust/api/watch.dart';
import '../theme/tokens.dart';
import 'shell.dart';

class DesktopHome extends StatefulWidget {
  const DesktopHome({super.key, this.windowCloseGuard = false});
  final bool windowCloseGuard;

  @override
  State<DesktopHome> createState() => _DesktopHomeState();
}

class _DesktopHomeState extends State<DesktopHome> with WindowListener {
  static const _local = bridge.MachineInfo(
    id: 'local',
    name: 'this_computer',
    kind: bridge.MachineKind.local,
    addresses: [],
  );

  late final String _appDir = _dataDirectory();
  late final bool _remoteOnly =
      currentDesktopPlatform() == DesktopPlatform.windows;
  List<bridge.MachineInfo> _machines = const [];
  (bridge.MachineInfo, MachineState)? _active;
  final _sessions = <String, DesktopEditorSession>{};
  int? _wikiBatch;
  bool _loading = true;
  bool _pairing = false;
  bool _closingWindow = false;

  @override
  void initState() {
    super.initState();
    if (widget.windowCloseGuard) {
      windowManager.addListener(this);
      unawaited(windowManager.setPreventClose(true));
    }
    if (!_remoteOnly) {
      _machines = const [_local];
      _activate(_local);
    }
    unawaited(_loadMachines());
  }

  @override
  void onWindowClose() => unawaited(_confirmWindowClose());

  Future<void> _confirmWindowClose() async {
    if (_closingWindow) return;
    _closingWindow = true;
    try {
      final dirty = {
        for (final session in _sessions.values)
          if (session.tabs case final tabs?)
            for (final tab in tabs.dirtyTabs) tab.doc!,
      };
      if (dirty.isNotEmpty) {
        final l10n = AppLocalizations.of(context);
        final choice = await showDialog<EditorCloseChoice>(
          context: context,
          builder: (context) => AlertDialog(
            title: Text(l10n.editor_unsaved_close),
            content: SingleChildScrollView(
              child: Text(
                dirty.map((doc) => editorBasename(doc.path)).join('\n'),
              ),
            ),
            actions: [
              TextButton(
                onPressed: () =>
                    Navigator.pop(context, EditorCloseChoice.cancel),
                child: Text(l10n.editor_cancel),
              ),
              TextButton(
                onPressed: () =>
                    Navigator.pop(context, EditorCloseChoice.discard),
                child: Text(l10n.editor_dont_save),
              ),
              TextButton(
                onPressed: () => Navigator.pop(context, EditorCloseChoice.save),
                child: Text(l10n.editor_save_all),
              ),
            ],
          ),
        );
        if (!mounted || choice == null || choice == EditorCloseChoice.cancel) {
          return;
        }
        if (choice == EditorCloseChoice.save) {
          for (final doc in dirty) {
            if (await doc.save() is! Saved) {
              if (mounted) {
                await showDialog<void>(
                  context: context,
                  builder: (context) => AlertDialog(
                    content: Text(l10n.d1_operation_failed),
                    actions: [
                      TextButton(
                        onPressed: () => Navigator.pop(context),
                        child: Text(l10n.common_close),
                      ),
                    ],
                  ),
                );
              }
              return;
            }
          }
        }
      }
      if (mounted) await windowManager.destroy();
    } finally {
      _closingWindow = false;
    }
  }

  MachineState _stateFor(bridge.MachineInfo info) => MachineState(
    watch: () => watchMachine(
      appDir: _appDir,
      machineId: info.id,
      daemonExe: Platform.environment['KRILL_DAEMON_EXE'],
      retryDelayMs: 1000,
    ),
  );

  Future<void> _loadMachines() async {
    try {
      final machines = await bridge.machines(appDir: _appDir);
      if (!mounted) return;
      setState(() {
        _machines = _remoteOnly
            ? machines
                  .where((info) => info.kind == bridge.MachineKind.remote)
                  .toList()
            : machines;
        if (_active == null) _activate(_machines.firstOrNull);
      });
    } on Exception {
      if (mounted) _error();
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _activate(bridge.MachineInfo? info) {
    if (info?.id == _active?.$1.id) return;
    _wikiBatch = null;
    final old = _active;
    if (old != null && _sessions[old.$1.id]?.tabs?.hasTabs != true) {
      _releaseMachine(old.$1.id);
    }
    if (info == null) {
      _active = null;
    } else {
      final session = _sessions.putIfAbsent(info.id, () {
        final state = _stateFor(info);
        unawaited(state.start());
        return DesktopEditorSession(state);
      });
      _active = (info, session.machine);
    }
  }

  void _releaseMachine(String id) {
    if (_sessions.remove(id) case final session?) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        session.dispose();
        session.machine.dispose();
      });
    }
  }

  Future<void> _addMachine() async {
    final result = await showDialog<(String, String)>(
      context: context,
      animationStyle: AnimationStyle.noAnimation,
      builder: (context) {
        final l10n = AppLocalizations.of(context);
        return AlertDialog(
          title: Text(l10n.d1_machine_add),
          content: _PairingForm(
            onSubmit: (values) => Navigator.pop(context, values),
            onCancel: () => Navigator.pop(context),
          ),
        );
      },
    );
    if (result == null || !mounted) return;
    await _pair(result);
  }

  Future<void> _pair((String, String) values) async {
    if (_pairing) return;
    setState(() => _pairing = true);
    try {
      final info = await bridge.addMachine(
        appDir: _appDir,
        pairUri: values.$1,
        name: values.$2,
        deviceName: Platform.localHostname,
      );
      if (!mounted) return;
      setState(() {
        _machines = [..._machines.where((item) => item.id != info.id), info];
        _activate(info);
      });
    } on bridge.PairingError catch (error) {
      if (mounted) {
        _error(
          registeredWithoutStorage:
              error.code == bridge.PairingErrorCode.registeredLocalStoreFailed,
        );
      }
    } on Exception {
      if (mounted) _error();
    } finally {
      if (mounted) setState(() => _pairing = false);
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
      setState(() {
        _machines = _machines.where((info) => info.id != id).toList();
        if (_active?.$1.id == id) {
          _activate(_remoteOnly ? _machines.firstOrNull : _local);
        }
        _releaseMachine(id);
      });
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
    if (widget.windowCloseGuard) windowManager.removeListener(this);
    for (final session in _sessions.values) {
      session.dispose();
      session.machine.dispose();
    }
    super.dispose();
  }

  void _reviewOnMachine(String id, int batch) {
    final machine = _machines.where((machine) => machine.id == id).firstOrNull;
    if (machine == null) return;
    setState(() {
      _activate(machine);
      _wikiBatch = batch;
    });
  }

  @override
  Widget build(BuildContext context) {
    final active = _active;
    if (active == null) return _firstConnection(context);
    final (info, machine) = active;
    return DesktopShell(
      key: ValueKey(info.id),
      machine: machine,
      editorSession: _sessions[info.id],
      appDir: _appDir,
      wikiMachineId: info.id,
      openWikiBatch: _wikiBatch,
      onReviewOnMachine: _reviewOnMachine,
      onPairCurator: _addMachine,
      local: info.kind == bridge.MachineKind.local,
      footer: (compact) => MachineSwitcher(
        machines: _machines,
        active: info,
        compact: compact,
        phase: machine.phase,
        onSelect: (info) => setState(() => _activate(info)),
        onAdd: _addMachine,
        onManage: _manage,
      ),
    );
  }

  Widget _firstConnection(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Scaffold(
      body: Column(
        children: [
          const Material(
            color: KrillColors.surfaceChrome,
            child: SizedBox(
              height: KrillSizes.barTop,
              child: Row(
                children: [
                  Expanded(child: DragToMoveArea(child: SizedBox.expand())),
                  WindowChrome(),
                ],
              ),
            ),
          ),
          Expanded(
            child: Center(
              child: _loading
                  ? Text(l10n.conn_connecting)
                  : SingleChildScrollView(
                      padding: const EdgeInsets.all(KrillSpace.mobileEdge),
                      child: Column(
                        mainAxisSize: MainAxisSize.min,
                        spacing: KrillSpace.paneGap,
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            l10n.d1_machine_add,
                            style: Theme.of(context).textTheme.headlineSmall,
                          ),
                          _PairingForm(onSubmit: _pair, submitting: _pairing),
                        ],
                      ),
                    ),
            ),
          ),
        ],
      ),
    );
  }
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
            child: Text(
              disconnected && machine.id == active.id
                  ? l10n.d1_machine_error_a11y(name(machine))
                  : name(machine),
            ),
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

class _PairingForm extends StatefulWidget {
  const _PairingForm({
    required this.onSubmit,
    this.onCancel,
    this.submitting = false,
  });

  final ValueChanged<(String, String)> onSubmit;
  final VoidCallback? onCancel;
  final bool submitting;

  @override
  State<_PairingForm> createState() => _PairingFormState();
}

class _PairingFormState extends State<_PairingForm> {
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
    final uri = _uri.text.trim();
    final name = _name.text.trim();
    return SizedBox(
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
            enabled: !widget.submitting,
            decoration: InputDecoration(labelText: l10n.d1_machine_pair_uri),
            onChanged: (_) => setState(() {}),
          ),
          TextField(
            controller: _name,
            enabled: !widget.submitting,
            decoration: InputDecoration(labelText: l10n.d1_machine_name),
            onChanged: (_) => setState(() {}),
          ),
          Align(
            alignment: Alignment.centerRight,
            child: Wrap(
              spacing: KrillSpace.rowGap,
              children: [
                if (widget.onCancel case final cancel?)
                  TextButton(onPressed: cancel, child: Text(l10n.common_close)),
                FilledButton(
                  onPressed: widget.submitting || uri.isEmpty || name.isEmpty
                      ? null
                      : () => widget.onSubmit((uri, name)),
                  child: Text(l10n.d1_machine_add),
                ),
              ],
            ),
          ),
        ],
      ),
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
