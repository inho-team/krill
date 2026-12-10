import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../mobile/first_connection.dart';
import '../../mobile/fleet.dart';
import '../../model/protocol.dart';
import '../../theme/tokens.dart';
import '../rpc.dart';
import '../syntax.dart';
import 'diff_screen.dart';

class GitEntry {
  const GitEntry({
    required this.path,
    required this.index,
    required this.worktree,
  });

  factory GitEntry.fromJson(JsonObject json) => GitEntry(
    path: json['path'] as String,
    index: json['index'] as String,
    worktree: json['worktree'] as String,
  );

  final String path, index, worktree;
  bool get staged => index != '.' && index != ' ' && index != '?';
  String get status => worktree == '.' || worktree == ' ' ? index : worktree;
  bool get deleted => status == 'D';
}

PopupMenuItem<String> changesMenuItem(AppLocalizations copy, String? cwd) {
  final available = cwd != null && cwd.isNotEmpty;
  return PopupMenuItem(
    value: 'changes',
    enabled: available,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(copy.editor_m_view_changes),
        if (!available)
          Text(copy.editor_m_no_folder, style: KrillType.mobileMeta),
      ],
    ),
  );
}

void openChanges(
  BuildContext context,
  Fleet fleet,
  SessionRef origin,
  String? cwd,
) {
  if (cwd == null || cwd.isEmpty) return;
  unawaited(
    Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (_) => ChangesScreen(
          fleet: fleet,
          machineId: origin.machineId,
          root: cwd,
          origin: origin,
        ),
      ),
    ),
  );
}

class ChangesScreen extends StatefulWidget {
  const ChangesScreen({
    super.key,
    required this.fleet,
    required this.machineId,
    required this.root,
    required this.origin,
    this.syntax = rustSyntaxHighlighter,
  });

  final Fleet fleet;
  final String machineId, root;
  final SessionRef origin;
  final SyntaxHighlighterFactory syntax;

  @override
  State<ChangesScreen> createState() => _ChangesScreenState();
}

class _ChangesScreenState extends State<ChangesScreen> {
  JsonObject? _status;
  Object? _error;
  Future<void>? _loading;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() =>
      _loading ??= _readStatus().whenComplete(() => _loading = null);

  Future<void> _readStatus() async {
    try {
      final machine = widget.fleet.machines[widget.machineId];
      if (machine == null) throw const RpcFailure(-32004, 'unavailable');
      final status = await MachineEditorRpc(machine)
          .call('git.status', {'path': widget.root});
      if (mounted) {
        setState(() {
          _status = status;
          _error = null;
        });
      }
    } catch (error) {
      if (mounted) setState(() => _error = error);
    }
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final status = _status;
    final machine = widget.fleet.store.machines
        .where((machine) => machine.id == widget.machineId)
        .firstOrNull;
    final details = [
      widget.origin.space,
      machine == null ? null : widget.fleet.store.nameOf(machine),
      status?['branch'] as String?,
    ].whereType<String>().where((part) => part.isNotEmpty).join(' · ');
    final root = status?['root'] as String? ?? widget.root;
    final entries = (status?['entries'] as List? ?? const [])
        .cast<JsonObject>();
    final error = _error;
    return Scaffold(
      appBar: AppBar(title: MobileTitle(copy.editor_m_changes)),
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (details.isNotEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: KrillSpace.mobileEdge,
                  vertical: 8,
                ),
                child: Text(details, style: KrillType.mobileMeta),
              ),
            Expanded(
              child: RefreshIndicator(
                onRefresh: _load,
                child: ListView.builder(
                  physics: const AlwaysScrollableScrollPhysics(),
                  itemCount: error != null || entries.isEmpty
                      ? 1
                      : entries.length + (status?['truncated'] == true ? 1 : 0),
                  itemBuilder: (context, index) {
                    if (error != null) {
                      return _message(
                        error is RpcFailure && error.code == -32014
                            ? copy.editor_m_not_repo
                            : copy.editor_m_changes_error,
                      );
                    }
                    if (status == null) {
                      return const Center(child: CircularProgressIndicator());
                    }
                    if (entries.isEmpty) {
                      return _message(copy.editor_m_changes_empty);
                    }
                    if (index == entries.length) {
                      return _message(copy.editor_m_changes_truncated);
                    }
                    final entry = GitEntry.fromJson(entries[index]);
                    return _ChangeTile(
                      entry: entry,
                      onTap: () => Navigator.of(context).push<void>(
                        MaterialPageRoute(
                          builder: (_) => DiffScreen(
                            fleet: widget.fleet,
                            machineId: widget.machineId,
                            root: root,
                            entry: entry,
                            origin: widget.origin,
                            syntax: widget.syntax,
                          ),
                        ),
                      ),
                    );
                  },
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  Widget _message(String message) => Padding(
    padding: const EdgeInsets.all(KrillSpace.mobileEdge),
    child: Text(message, style: KrillType.mobileBody),
  );
}

class _ChangeTile extends StatelessWidget {
  const _ChangeTile({required this.entry, this.onTap});

  final GitEntry entry;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final split = entry.path.lastIndexOf('/');
    final name = entry.path.substring(split + 1);
    final folder = split < 0 ? '' : entry.path.substring(0, split);
    return InkWell(
      onTap: onTap,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 64),
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: KrillSpace.mobileEdge,
            vertical: 8,
          ),
          child: Row(
            children: [
              SizedBox(
                width: 30,
                child: Text(entry.status, style: KrillType.mobileBody),
              ),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      name,
                      style: KrillType.mobileBody.copyWith(
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    if (folder.isNotEmpty)
                      Text(
                        folder,
                        textDirection: TextDirection.rtl,
                        textAlign: TextAlign.left,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: KrillType.mobileMeta,
                      ),
                    if (entry.staged)
                      Text(copy.editor_m_staged, style: KrillType.mobileMeta),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
