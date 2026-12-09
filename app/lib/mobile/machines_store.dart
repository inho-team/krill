import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';

import '../src/rust/api/machines.dart' as bridge;
import '../src/rust/api/machines.dart' show MachineInfo, MachineKind;

class MachinesStore extends ChangeNotifier {
  MachinesStore({
    required this._list,
    required this._add,
    required this._forget,
    this.appDir,
  });

  factory MachinesStore.bridged(String appDir) => MachinesStore(
    appDir: appDir,
    list: () => bridge.machines(appDir: appDir),
    add: (uri, device) => bridge.addMachine(
      appDir: appDir,
      pairUri: uri,
      deviceName: device,
      name: '',
    ),
    forget: (id) => bridge.removeMachine(appDir: appDir, id: id),
  );

  final String? appDir;
  final Future<List<MachineInfo>> Function() _list;
  final Future<MachineInfo> Function(String, String) _add;
  final Future<void> Function(String) _forget;
  final Map<String, MachineInfo> _machines = {};
  Map<String, String> _names = {};

  List<MachineInfo> get machines => List.unmodifiable(_machines.values);
  MachineInfo? operator [](String id) => _machines[id];

  String nameOf(MachineInfo machine) =>
      _names[machine.id] ??
      (machine.name.isEmpty
          ? machine.addresses.firstOrNull ?? machine.id
          : machine.name);

  File? get _namesFile {
    final directory = appDir;
    return directory == null ? null : File('$directory/mobile_names.json');
  }

  Future<void> load() async {
    final entries = await _list();
    final file = _namesFile;
    if (file != null && await file.exists()) {
      final raw = jsonDecode(await file.readAsString()) as Map<String, dynamic>;
      _names = Map<String, String>.from(raw);
    }
    _replaceMachines(entries);
  }

  void _replaceMachines(List<MachineInfo> entries) {
    _machines
      ..clear()
      ..addEntries(
        entries
            .where((machine) => machine.kind == MachineKind.remote)
            .map((machine) => MapEntry(machine.id, machine)),
      );
    notifyListeners();
  }

  Future<void> pair(String uri, String device) async {
    await _add(uri, device);
    _replaceMachines(await _list());
  }

  Future<void> rename(String id, String name) async {
    final trimmed = name.trim();
    if (trimmed.isEmpty || !_machines.containsKey(id)) return;
    await _saveNames({..._names, id: trimmed});
    notifyListeners();
  }

  Future<void> remove(String id) async {
    await _forget(id);
    _machines.remove(id);
    // Existing aliases cannot apply to a new pairing, which gets a new id.
    notifyListeners();
    await _saveNames({..._names}..remove(id));
  }

  Future<void> _saveNames(Map<String, String> names) async {
    final file = _namesFile;
    if (file != null) {
      final pending = File('${file.path}.tmp');
      await pending.writeAsString(jsonEncode(names), flush: true);
      await pending.rename(file.path);
    }
    _names = names;
  }
}
