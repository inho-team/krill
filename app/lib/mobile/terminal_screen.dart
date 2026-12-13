import 'dart:async';
import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:xterm_plus/xterm_plus.dart' show TerminalKey;

import '../editor/mobile/changes_screen.dart';
import '../l10n/app_localizations.dart';
import '../model/machine_state.dart';
import '../src/rust/api/term_size.dart';
import '../terminal/terminal_pane.dart';
import 'compose_sheet.dart';
import 'connection_line.dart';
import 'first_connection.dart';
import 'fleet.dart';
import 'key_bar.dart';
import 'policy_sheet.dart';
import 'session_row.dart';
import 'size_chip.dart';

class PhoneTextSize extends ValueNotifier<double> {
  PhoneTextSize({this.file}) : super(13);

  final File? file;
  Future<void> _saved = Future.value();

  Future<void> load() async {
    final source = file;
    if (source == null) return;
    try {
      final size = double.tryParse(await source.readAsString());
      if (size != null && size.isFinite) value = size.clamp(9, 24);
    } on FileSystemException {
      // A fresh installation has no saved size.
    }
  }

  void scale(double initial, double factor) =>
      value = (initial * factor).clamp(9, 24);

  void save() {
    final target = file;
    if (target == null) return;
    final size = value;
    _saved = _saved
        .then((_) async {
          await target.parent.create(recursive: true);
          final next = File('${target.path}.tmp');
          await next.writeAsString(size.toString(), flush: true);
          await next.rename(target.path);
        })
        .catchError((Object _) {});
  }
}

class TerminalScreen extends StatefulWidget {
  const TerminalScreen({
    super.key,
    required this.fleet,
    required this.session,
    required this.textSize,
    required this.onSettings,
    required this.onChat,
  });

  final Fleet fleet;
  final SessionRef session;
  final PhoneTextSize textSize;
  final Future<void> Function() onSettings;
  final VoidCallback onChat;

  @override
  State<TerminalScreen> createState() => _TerminalScreenState();
}

class _TerminalScreenState extends State<TerminalScreen> {
  final _controls = PhoneTerminalControls();
  final _modifiers = MobileModifiers();
  final _pointers = <int, Offset>{};
  double? _pinchDistance;
  double _pinchSize = 13;
  MachineState? _policyMachine;
  bool _ready = false;
  int? _minutes;

  MachineState? get _machine => widget.fleet.machines[widget.session.machineId];

  @override
  void initState() {
    super.initState();
    widget.fleet.addListener(_fleetChanged);
    _fleetChanged();
  }

  void _fleetChanged() {
    final live = widget.fleet.online(widget.session.machineId);
    final machine = live ? _machine : null;
    if (!identical(machine, _policyMachine)) {
      _policyMachine = machine;
      if (machine != null) unawaited(_readPolicy(machine));
    }
    if (mounted) setState(() {});
  }

  Future<void> _readPolicy(MachineState machine) async {
    try {
      final policy = await machine.rpc(
        (rpc) => rpc.termSizePolicy(id: widget.session.term.id),
      );
      if (!mounted || !identical(machine, _policyMachine)) return;
      setState(() {
        _minutes = policy.restoreAfterMinutes;
        _ready = true;
      });
    } on Exception {
      if (mounted && identical(machine, _policyMachine)) {
        setState(() => _ready = false);
      }
    }
  }

  Future<void> _choosePolicy() => showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (sheet) => PolicySheet(
      selected: _minutes,
      onChange: (minutes) async {
        final machine = _machine;
        if (machine == null) throw StateError('Machine is offline');
        await machine.rpc(
          (rpc) => rpc.termSizeSetPolicy(
            id: widget.session.term.id,
            policy: SizePolicyView(restoreAfterMinutes: minutes),
          ),
        );
        if (mounted) setState(() => _minutes = minutes);
        if (sheet.mounted) Navigator.pop(sheet);
      },
      onDefault: () async {
        Navigator.pop(sheet);
        await widget.onSettings();
        if (_policyMachine case final MachineState machine when mounted) {
          await _readPolicy(machine);
        }
      },
    ),
  );

  Future<void> _compose() => showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (sheet) => ComposeSheet(
      onPaste: _controls.paste,
      onEnter: () => _controls.key(TerminalKey.enter),
      onSubmitted: () => Navigator.pop(sheet),
    ),
  );

  void _pointerDown(PointerDownEvent event) {
    _pointers[event.pointer] = event.position;
    if (_pointers.length == 2) {
      final distance = _distance;
      _pinchDistance = distance > 0 ? distance : null;
      _pinchSize = widget.textSize.value;
    }
  }

  void _pointerMove(PointerMoveEvent event) {
    if (!_pointers.containsKey(event.pointer)) return;
    _pointers[event.pointer] = event.position;
    final distance = _pinchDistance;
    if (distance != null && _pointers.length == 2) {
      widget.textSize.scale(_pinchSize, _distance / distance);
    }
  }

  double get _distance =>
      (_pointers.values.first - _pointers.values.last).distance;

  void _pointerEnd(PointerEvent event) {
    _pointers.remove(event.pointer);
    if (_pinchDistance == null) return;
    _pinchDistance = null;
    widget.textSize.save();
  }

  Future<void> _restore() async {
    final copy = AppLocalizations.of(context);
    try {
      final session = widget.session;
      await widget.fleet.rpc(
        session.machineId,
        (rpc) => rpc.termSizeReclaim(id: session.term.id),
      );
    } on Exception {
      if (mounted) {
        ScaffoldMessenger.of(context)
            .showSnackBar(SnackBar(content: Text(copy.m1_row_restore_failed)));
      }
    }
  }

  @override
  void dispose() {
    widget.fleet.removeListener(_fleetChanged);
    _modifiers.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final live = widget.fleet.online(widget.session.machineId);
    final term = _machine?.terms[widget.session.term.id] ?? widget.session.term;
    return Scaffold(
      appBar: AppBar(
        title: MobileTitle(widget.session.title),
        actions: [
          MobileStatusMark(term.status),
          PopupMenuButton<String>(
            tooltip: copy.common_more,
            onSelected: (action) {
              if (action == 'changes') {
                openChanges(context, widget.fleet, widget.session, term.cwd);
              } else if (action == 'chat') {
                widget.onChat();
              } else {
                _restore();
              }
            },
            itemBuilder: (_) => [
              changesMenuItem(copy, term.cwd),
              PopupMenuItem(value: 'chat', child: Text(copy.m3_menu_chat)),
              PopupMenuItem(
                value: 'restore',
                enabled: live,
                child: Text(copy.m3_menu_desktop_size),
              ),
            ],
          ),
        ],
      ),
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            ConnectionLine(
              fleet: widget.fleet,
              machineId: widget.session.machineId,
            ),
            Align(
              alignment: Alignment.centerLeft,
              child: SizeChip(
                minutes: _minutes,
                ready: _ready,
                onTap: live ? _choosePolicy : null,
              ),
            ),
            Expanded(
              child: Listener(
                onPointerDown: _pointerDown,
                onPointerMove: _pointerMove,
                onPointerUp: _pointerEnd,
                onPointerCancel: _pointerEnd,
                child: ValueListenableBuilder<double>(
                  valueListenable: widget.textSize,
                  builder: (context, size, _) => TerminalPane(
                    session: live ? _machine?.session : null,
                    termId: term.id,
                    phone: true,
                    inputBlocked: !live,
                    controls: _controls,
                    fontSize: size,
                    transformInput: _modifiers.transform,
                  ),
                ),
              ),
            ),
            KeyBar(
              enabled: live,
              controls: _controls,
              modifiers: _modifiers,
              onCompose: _compose,
            ),
          ],
        ),
      ),
    );
  }
}
