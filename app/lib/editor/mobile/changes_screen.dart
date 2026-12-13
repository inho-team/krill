import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../mobile/first_connection.dart';
import '../../mobile/fleet.dart';
import '../../model/protocol.dart' show RpcFailure;
import '../../src/rust/api/git/views.dart' hide GitLogView;
import '../../scm/git_log_view.dart';
import '../../scm/scm_model.dart';
import '../../scm/scm_panel.dart';
import '../../theme/tokens.dart';
import '../syntax.dart';
import 'diff_screen.dart';
import 'mobile_doc.dart';

class GitEntry {
  const GitEntry({
    required this.path,
    required this.index,
    required this.worktree,
  });

  factory GitEntry.fromView(GitEntryView view) =>
      GitEntry(path: view.path, index: view.index, worktree: view.worktree);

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
  MobileEditorRpc? _rpc;
  ScmModel? _model;
  Object? _statusError;
  int _statusRequest = 0;

  @override
  void initState() {
    super.initState();
    if (widget.root.isEmpty) return;
    final rpc = _rpc = MobileEditorRpc(widget.fleet, widget.machineId);
    _model = ScmModel(
      rpc: rpc.rpc,
      guardStatus: _guardStatus,
      raw: rpc.rawEvents,
      reconnected: rpc.reconnected,
      path: widget.root,
    );
    if (!rpc.connected) rpc.addListener(_loadWhenConnected);
  }

  void _loadWhenConnected() {
    final rpc = _rpc!;
    if (!rpc.connected) return;
    rpc.removeListener(_loadWhenConnected);
    unawaited(_model!.reload());
  }

  @override
  void dispose() {
    _model?.dispose();
    _rpc?.dispose();
    super.dispose();
  }

  Future<GitStatusView> _guardStatus(
    Future<GitStatusView> Function() read,
  ) async {
    final request = ++_statusRequest;
    try {
      final status = await read();
      if (mounted && request == _statusRequest && _statusError != null) {
        setState(() => _statusError = null);
      }
      return status;
    } catch (error) {
      if (mounted && request == _statusRequest) {
        setState(() => _statusError = error);
      }
      rethrow;
    }
  }

  /// The worktree root the daemon reported, or null when it sent none.
  static String? _rootOf(GitStatusView? status) {
    final root = status?.root;
    return root == null || root.isEmpty ? null : root;
  }

  void _openFile(String path) {
    final status = _model?.status;
    final entry = status?.entries
        .where((entry) => entry.path == path)
        .firstOrNull;
    if (entry == null) return;
    unawaited(
      Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (_) => DiffScreen(
            fleet: widget.fleet,
            machineId: widget.machineId,
            root: _rootOf(status) ?? widget.root,
            entry: GitEntry.fromView(entry),
            origin: widget.origin,
            syntax: widget.syntax,
          ),
        ),
      ),
    );
  }

  void _openLog(ScmModel model) {
    final rpc = _rpc!;
    final path = _rootOf(model.status) ?? model.path;
    final folder = path
        .split(RegExp(r'[/\\]'))
        .lastWhere((part) => part.isNotEmpty, orElse: () => path);
    unawaited(
      Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (context) => Scaffold(
            appBar: AppBar(
              title: MobileTitle(
                AppLocalizations.of(context).scm_log_title(folder),
              ),
            ),
            body: SafeArea(
              child: GitLogView(
                rpc: rpc.rpc,
                raw: rpc.rawEvents,
                path: path,
                model: model,
                phone: true,
                onConflict: () {
                  if (ModalRoute.of(context)?.isCurrent == true) {
                    Navigator.of(context).pop();
                  }
                },
              ),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final model = _model;
    final error = _statusError;
    final machine = widget.fleet.store.machines
        .where((machine) => machine.id == widget.machineId)
        .firstOrNull;
    final details = [
      widget.origin.space,
      if (machine != null) widget.fleet.store.nameOf(machine),
    ].whereType<String>().where((part) => part.isNotEmpty).join(' · ');
    final message = switch (error) {
      RpcFailure(code: -32014) => copy.editor_m_not_repo,
      _ when widget.root.isEmpty => copy.editor_m_no_folder,
      _ when model == null || error != null => copy.editor_m_changes_error,
      _ => null,
    };
    final body = message != null
        ? ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.all(KrillSpace.mobileEdge),
            children: [Text(message, style: KrillType.mobileBody)],
          )
        : ScmPanel(
            model: model!,
            phone: true,
            onOpenFile: _openFile,
            onOpenLog: () => _openLog(model),
          );

    return Scaffold(
      appBar: AppBar(title: MobileTitle(copy.scm_source_control)),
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
              child: model == null
                  ? body
                  : RefreshIndicator(onRefresh: model.reload, child: body),
            ),
          ],
        ),
      ),
    );
  }
}
