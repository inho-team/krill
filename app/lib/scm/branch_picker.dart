import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../model/rpc_text.dart';
import '../theme/tokens.dart';
import 'scm_controls.dart';
import 'scm_model.dart';

typedef _Checkout = ({String name, bool create, String? start});

Future<void> showBranchPicker(
  BuildContext context,
  ScmModel model, {
  bool phone = false,
}) async {
  final l10n = AppLocalizations.of(context);
  final result = await showDialog<_Checkout>(
    context: context,
    builder: (context) => _BranchPicker(model: model),
  );
  if (result == null || !context.mounted || !model.allowed.checkout) return;
  if (phone &&
      !await confirmScmAction(
        context,
        message: l10n.scm_confirm_checkout(result.name),
        action: result.create ? l10n.scm_create_branch : l10n.scm_checkout,
      )) {
    return;
  }
  if (context.mounted && model.allowed.checkout) {
    await model.checkout(
      result.name,
      create: result.create,
      start: result.start,
    );
  }
}

class _BranchPicker extends StatefulWidget {
  const _BranchPicker({required this.model});
  final ScmModel model;

  @override
  State<_BranchPicker> createState() => _BranchPickerState();
}

class _BranchPickerState extends State<_BranchPicker> {
  late final Future<JsonObject> _branches;
  String _query = '';
  String _name = '';
  String _start = '';
  bool _creating = false;

  @override
  void initState() {
    super.initState();
    final model = widget.model;
    _branches = model.call('git.branches', {'path': model.path});
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(_creating ? l10n.scm_new_branch : l10n.scm_branch),
      content: SizedBox(
        width: KrillSizes.panelSide,
        height: _creating ? null : KrillSizes.panelMin,
        child: _creating
            ? Column(
                mainAxisSize: MainAxisSize.min,
                spacing: KrillSpace.paneGap,
                children: [
                  TextField(
                    autofocus: true,
                    onChanged: (value) => setState(() => _name = value.trim()),
                    decoration: InputDecoration(
                      labelText: l10n.scm_branch_name,
                    ),
                  ),
                  TextField(
                    onChanged: (value) => _start = value.trim(),
                    decoration: InputDecoration(
                      labelText: l10n.scm_branch_start,
                    ),
                  ),
                ],
              )
            : Column(
                children: [
                  TextField(
                    autofocus: true,
                    onChanged: (value) =>
                        setState(() => _query = value.trim().toLowerCase()),
                    decoration: InputDecoration(
                      labelText: l10n.scm_find_branch,
                    ),
                  ),
                  Expanded(
                    child: FutureBuilder<JsonObject>(
                      future: _branches,
                      builder: (context, snapshot) {
                        if (snapshot.hasError) {
                          return Center(
                            child: Text(rpcText(l10n, snapshot.error!)),
                          );
                        }
                        final data = snapshot.data;
                        if (data == null) {
                          return Center(child: Text(l10n.d3_loading_changes));
                        }
                        return _list(data);
                      },
                    ),
                  ),
                ],
              ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.d1_cancel),
        ),
        FilledButton(
          onPressed: !_creating
              ? () => setState(() => _creating = true)
              : _name.isEmpty
              ? null
              : () => Navigator.pop(context, (
                  name: _name,
                  create: true,
                  start: _start.isEmpty ? null : _start,
                )),
          child: Text(_creating ? l10n.scm_create_branch : l10n.scm_new_branch),
        ),
      ],
    );
  }

  Widget _list(JsonObject data) {
    final local = (data['local'] as List).cast<JsonObject>();
    final names = {for (final branch in local) branch['name'] as String};
    final current = data['current'];
    final root = widget.model.status?['root'];
    return ListView(
      children: [
        for (final branch in local)
          if ((branch['name'] as String).toLowerCase().contains(_query))
            _row(
              branch['name'] as String,
              selected: branch['name'] == current,
              otherWorktree: branch['worktree'] == root
                  ? null
                  : branch['worktree'] as String?,
            ),
        for (final remote in (data['remote'] as List).cast<String>())
          if (remote.toLowerCase().contains(_query))
            _row(remote, remote: true, localNames: names),
      ],
    );
  }

  Widget _row(
    String label, {
    bool selected = false,
    String? otherWorktree,
    bool remote = false,
    Set<String> localNames = const {},
  }) {
    final name = remote && label.startsWith('origin/')
        ? label.substring(7)
        : label;
    final enabled =
        !selected && otherWorktree == null && !localNames.contains(name);
    return ListTile(
      title: Text(label),
      subtitle: otherWorktree == null ? null : Text(otherWorktree),
      trailing: selected ? const Icon(Icons.check) : null,
      enabled: enabled,
      onTap: enabled
          ? () =>
                Navigator.pop(context, (name: name, create: false, start: null))
          : null,
    );
  }
}
