import 'package:material_ui/material_ui.dart';

import '../inbox/inbox_screen.dart';
import '../l10n/app_localizations.dart';
import '../model/agents.dart';
import '../theme/tokens.dart';
import 'connection_line.dart';
import 'first_connection.dart';
import 'fleet.dart';
import 'session_row.dart';

class SessionList extends StatefulWidget {
  const SessionList({
    super.key,
    required this.fleet,
    required this.onOpen,
    required this.onMachines,
    required this.onSettings,
  });

  final Fleet fleet;
  final ValueChanged<SessionRef> onOpen;
  final VoidCallback onMachines;
  final VoidCallback onSettings;

  @override
  State<SessionList> createState() => _SessionListState();
}

class _SessionListState extends State<SessionList> {
  bool _bySpace = false;
  bool _showIdle = false;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.fleet,
    builder: (context, _) {
      final copy = AppLocalizations.of(context);
      final groups = widget.fleet.groups();
      final empty = groups.isEmpty;
      final inboxCount = widget.fleet.openInboxCount;
      return Scaffold(
        appBar: AppBar(
          title: MobileTitle(copy.m1_title),
          actions: [
            IconButton(
              tooltip: copy.inbox_button_label(inboxCount),
              style: IconButton.styleFrom(
                minimumSize: const Size.square(KrillSizes.touchMin),
                visualDensity: VisualDensity.standard,
              ),
              icon: Badge(
                isLabelVisible: inboxCount > 0,
                alignment: AlignmentDirectional.bottomEnd,
                offset: Offset.zero,
                backgroundColor: KrillColors.statusBlockedChip,
                textColor: KrillColors.statusBlocked,
                textStyle: KrillType.uiChip,
                label: ExcludeSemantics(child: Text('$inboxCount')),
                child: const Icon(Icons.inbox_outlined),
              ),
              onPressed: () => Navigator.of(context).push<void>(
                MaterialPageRoute(
                  builder: (_) => InboxScreen(fleet: widget.fleet),
                ),
              ),
            ),
            PopupMenuButton<bool>(
              tooltip: copy.m1_sort_a11y,
              icon: const Icon(Icons.sort),
              initialValue: _bySpace,
              onSelected: (value) => setState(() => _bySpace = value),
              itemBuilder: (_) => [
                PopupMenuItem(value: false, child: Text(copy.m1_sort_priority)),
                PopupMenuItem(value: true, child: Text(copy.m1_sort_grouped)),
              ],
            ),
            PopupMenuButton<String>(
              tooltip: copy.common_more,
              onSelected: (value) => value == 'settings'
                  ? widget.onSettings()
                  : widget.onMachines(),
              itemBuilder: (_) => [
                PopupMenuItem(value: 'settings', child: Text(copy.m4_title)),
                PopupMenuItem(value: 'machines', child: Text(copy.m5_manage)),
              ],
            ),
          ],
        ),
        body: SafeArea(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              ConnectionLine(fleet: widget.fleet),
              Expanded(
                child: empty
                    ? _empty(copy)
                    : ListView(
                        children: _bySpace
                            ? _spaceRows(groups, copy)
                            : _priorityRows(groups, copy),
                      ),
              ),
            ],
          ),
        ),
      );
    },
  );

  Widget _empty(AppLocalizations copy) => Center(
    child: Padding(
      padding: const EdgeInsets.all(KrillSpace.mobileEdge),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Text(
            copy.m1_empty_title,
            style: KrillType.uiTitle,
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 8),
          Text(
            copy.m1_empty_body,
            style: KrillType.mobileMeta,
            textAlign: TextAlign.center,
          ),
        ],
      ),
    ),
  );

  List<Widget> _priorityRows(
    List<(AgentGroupKind, List<SessionRef>)> groups,
    AppLocalizations copy,
  ) => [
    for (final (kind, sessions) in groups)
      if (kind == AgentGroupKind.idle) ...[
        ListTile(
          title: Text(copy.m1_idle_collapsed(sessions.length)),
          trailing: Icon(_showIdle ? Icons.expand_less : Icons.expand_more),
          onTap: () => setState(() => _showIdle = !_showIdle),
        ),
        if (_showIdle) ...sessions.map(_row),
      ] else ...[
        _header(switch (kind) {
          AgentGroupKind.pinned => copy.common_status_pinned,
          AgentGroupKind.blocked => copy.common_status_blocked,
          AgentGroupKind.done => copy.common_status_done,
          AgentGroupKind.working => copy.common_status_working,
          AgentGroupKind.idle => copy.common_status_idle,
        }),
        ...sessions.map(_row),
      ],
  ];

  List<Widget> _spaceRows(
    List<(AgentGroupKind, List<SessionRef>)> groups,
    AppLocalizations copy,
  ) {
    final spaces = <(String, String), List<SessionRef>>{};
    for (final (_, sessions) in groups) {
      for (final session in sessions) {
        final key = (
          session.machineId,
          session.space ?? copy.d3_panel_no_folder_sub,
        );
        (spaces[key] ??= []).add(session);
      }
    }
    return [
      for (final entry in spaces.entries) ...[
        _header(entry.key.$2),
        ...entry.value.map(_row),
      ],
    ];
  }

  Widget _header(String title) => Padding(
    padding: const EdgeInsets.fromLTRB(
      KrillSpace.mobileEdge,
      12,
      KrillSpace.mobileEdge,
      4,
    ),
    child: Semantics(
      header: true,
      child: Text(title, style: KrillType.mobileMeta),
    ),
  );

  Widget _row(SessionRef session) => SessionRow(
    key: ValueKey(session.key),
    fleet: widget.fleet,
    session: session,
    onOpen: () {
      widget.fleet.markRead(session);
      widget.onOpen(session);
    },
  );
}
