import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../src/rust/api/machines.dart';
import '../theme/tokens.dart';
import 'first_connection.dart';
import 'machines_store.dart';

class MachineManagement extends StatelessWidget {
  const MachineManagement({
    super.key,
    required this.store,
    required this.deviceName,
    this.beforeRemove,
  });

  final MachinesStore store;
  final String deviceName;
  final Future<void> Function(String id)? beforeRemove;

  Future<void> _rename(BuildContext context, MachineInfo machine) async {
    final copy = AppLocalizations.of(context);
    final name = await showDialog<String>(
      context: context,
      builder: (context) => _RenameMachine(name: store.nameOf(machine)),
    );
    if (name == null || !context.mounted) return;
    try {
      await store.rename(machine.id, name);
    } on Exception {
      if (context.mounted) _failure(context, copy);
    }
  }

  Future<void> _remove(BuildContext context, MachineInfo machine) async {
    final copy = AppLocalizations.of(context);
    final confirmed = await showModalBottomSheet<bool>(
      context: context,
      useSafeArea: true,
      builder: (context) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(KrillSpace.mobileEdge),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              MobileTitle(copy.m5_remove_confirm),
              const SizedBox(height: 12),
              FilledButton(
                onPressed: () => Navigator.pop(context, true),
                child: Text(copy.m5_remove),
              ),
              TextButton(
                onPressed: () => Navigator.pop(context),
                child: Text(copy.m5_cancel),
              ),
            ],
          ),
        ),
      ),
    );
    if (confirmed != true || !context.mounted) return;
    try {
      await beforeRemove?.call(machine.id);
      await store.remove(machine.id);
      if (context.mounted && store.machines.isEmpty) Navigator.pop(context);
    } on Exception {
      if (context.mounted) _failure(context, copy);
    }
  }

  void _failure(BuildContext context, AppLocalizations copy) =>
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text(copy.common_send_failed)));

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    return Scaffold(
      appBar: AppBar(title: MobileTitle(copy.m5_manage)),
      body: SafeArea(
        child: ListenableBuilder(
          listenable: store,
          builder: (context, _) => ListView(
            children: [
              for (final machine in store.machines)
                ListTile(
                  title: Text(store.nameOf(machine)),
                  trailing: PopupMenuButton<String>(
                    tooltip: copy.common_more,
                    onSelected: (action) {
                      if (action == 'rename') {
                        _rename(context, machine);
                      } else {
                        _remove(context, machine);
                      }
                    },
                    itemBuilder: (_) => [
                      PopupMenuItem(
                        value: 'rename',
                        child: Text(copy.m5_rename),
                      ),
                      PopupMenuItem(
                        value: 'remove',
                        child: Text(copy.m5_remove),
                      ),
                    ],
                  ),
                ),
              ListTile(
                leading: const Icon(Icons.add),
                title: Text(copy.m5_connect),
                onTap: () => Navigator.of(context).push<void>(
                  MaterialPageRoute(
                    builder: (context) => FirstConnection(
                      store: store,
                      deviceName: deviceName,
                      onPaired: () => Navigator.pop(context),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _RenameMachine extends StatefulWidget {
  const _RenameMachine({required this.name});

  final String name;

  @override
  State<_RenameMachine> createState() => _RenameMachineState();
}

class _RenameMachineState extends State<_RenameMachine> {
  late final TextEditingController _name = TextEditingController(
    text: widget.name,
  );

  @override
  void dispose() {
    _name.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(copy.m5_rename),
      content: TextField(
        autofocus: true,
        controller: _name,
        maxLength: 64,
        decoration: InputDecoration(labelText: copy.m5_machine_name),
        onSubmitted: (value) => Navigator.pop(context, value),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(copy.m5_cancel),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(context, _name.text),
          child: Text(copy.m5_save),
        ),
      ],
    );
  }
}
