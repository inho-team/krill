import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../theme/tokens.dart';
import 'fleet.dart';

class SessionRow extends StatefulWidget {
  const SessionRow({
    super.key,
    required this.fleet,
    required this.session,
    required this.onOpen,
  });

  final Fleet fleet;
  final SessionRef session;
  final VoidCallback onOpen;

  @override
  State<SessionRow> createState() => _SessionRowState();
}

class _SessionRowState extends State<SessionRow> {
  bool _restoring = false;
  bool _failed = false;

  Future<void> _restore() async {
    setState(() {
      _restoring = true;
      _failed = false;
    });
    try {
      final session = widget.session;
      await widget.fleet.rpc(
        session.machineId,
        (rpc) => rpc.termSizeReclaim(id: session.term.id),
      );
    } on Exception {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _restoring = false);
    }
  }

  Future<bool> _swipe(DismissDirection direction) async {
    final fleet = widget.fleet;
    final session = widget.session;
    final copy = AppLocalizations.of(context);
    if (direction == DismissDirection.endToStart) {
      try {
        await fleet.rpc(
          session.machineId,
          (rpc) => rpc.sendBytes(id: session.term.id, bytes: const [0x1b]),
        );
      } on Exception {
        if (mounted) {
          ScaffoldMessenger.of(context)
              .showSnackBar(SnackBar(content: Text(copy.common_send_failed)));
        }
      }
    } else {
      final action = await showModalBottomSheet<String>(
        context: context,
        builder: (context) => SafeArea(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              ListTile(
                title: Text(
                  fleet.pinned(session) ? copy.m1_unpin : copy.m1_swipe_pin,
                ),
                onTap: () => Navigator.pop(context, 'pin'),
              ),
              ListTile(
                title: Text(copy.m1_action_read_a11y),
                onTap: () => Navigator.pop(context, 'read'),
              ),
            ],
          ),
        ),
      );
      if (action == 'pin') fleet.togglePin(session);
      if (action == 'read') fleet.markRead(session);
    }
    return false;
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final fleet = widget.fleet;
    final session = widget.session;
    final term = session.term;
    final machine = fleet.store[session.machineId]!;
    final live = fleet.online(session.machineId);
    final canEscape =
        term.status == AgentStatus.blocked ||
        term.status == AgentStatus.working;
    final time = _elapsed(copy, term.statusChangedAt);
    final details = [
      if (session.space case final String space when space.isNotEmpty) space,
      fleet.store.nameOf(machine),
      if (fleet.preview(session) case final String preview
          when preview.isNotEmpty)
        preview,
    ].join(' · ');
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Dismissible(
          key: ValueKey(session.key),
          direction: !live
              ? DismissDirection.none
              : canEscape
              ? DismissDirection.horizontal
              : DismissDirection.startToEnd,
          confirmDismiss: _swipe,
          background: _swipeLabel(copy.m1_swipe_pin),
          secondaryBackground: _swipeLabel(copy.m1_swipe_esc, trailing: true),
          child: Material(
            color: KrillColors.surfaceCanvas,
            child: InkWell(
              onTap: live ? widget.onOpen : null,
              child: ConstrainedBox(
                constraints: const BoxConstraints(
                  minHeight: KrillSizes.mobileRow,
                ),
                child: Padding(
                  padding: const EdgeInsets.symmetric(
                    horizontal: KrillSpace.mobileEdge,
                    vertical: 10,
                  ),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Padding(
                        padding: const EdgeInsets.only(top: 3),
                        child: MobileStatusMark(term.status),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Wrap(
                              spacing: 8,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: [
                                Text(
                                  session.title,
                                  style: KrillType.mobileBody.copyWith(
                                    fontWeight: fleet.unread(session)
                                        ? FontWeight.w600
                                        : FontWeight.w400,
                                    color: live
                                        ? KrillColors.textPrimary
                                        : KrillColors.textMuted,
                                  ),
                                ),
                                if (time != null)
                                  Text(time, style: KrillType.mobileMeta),
                              ],
                            ),
                            Text(
                              details,
                              style: KrillType.mobileMeta,
                              overflow: TextOverflow.ellipsis,
                              maxLines:
                                  MediaQuery.textScalerOf(context).scale(1) >
                                      1.5
                                  ? null
                                  : 1,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ),
        ),
        if (term.size.mode == SizeMode.phoneSized)
          Padding(
            padding: const EdgeInsets.symmetric(
              horizontal: KrillSpace.mobileEdge,
            ),
            child: Wrap(
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(
                  _failed ? copy.m1_row_restore_failed : copy.m1_row_sized,
                  style: KrillType.mobileMeta.copyWith(
                    color: _failed
                        ? KrillColors.feedbackError
                        : KrillColors.textMuted,
                  ),
                ),
                TextButton(
                  onPressed: live && !_restoring ? _restore : null,
                  child: Text(
                    _restoring
                        ? copy.m1_row_restore_loading
                        : copy.m1_row_restore,
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }

  Widget _swipeLabel(String label, {bool trailing = false}) => ColoredBox(
    color: KrillColors.surfaceRaised,
    child: Align(
      alignment: trailing ? Alignment.centerRight : Alignment.centerLeft,
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: KrillSpace.mobileEdge),
        child: Text(label, style: KrillType.mobileBody),
      ),
    ),
  );
}

class MobileStatusMark extends StatelessWidget {
  const MobileStatusMark(this.status, {super.key});

  final AgentStatus? status;

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final (icon, color, label) = switch (status) {
      AgentStatus.blocked => (
        Icons.priority_high,
        KrillColors.statusBlocked,
        copy.common_status_blocked,
      ),
      AgentStatus.done => (
        Icons.check,
        KrillColors.statusDone,
        copy.common_status_done,
      ),
      AgentStatus.working => (
        Icons.circle,
        KrillColors.statusWorking,
        copy.common_status_working,
      ),
      _ => (
        Icons.circle_outlined,
        KrillColors.statusIdle,
        copy.common_status_idle,
      ),
    };
    return Icon(icon, size: 16, color: color, semanticLabel: label);
  }
}

String? _elapsed(AppLocalizations copy, DateTime? changed) {
  if (changed == null) return null;
  final age = DateTime.now().difference(changed);
  if (age.inDays > 0) return copy.common_time_spoken_day(age.inDays);
  if (age.inHours > 0) return copy.common_time_spoken_hour(age.inHours);
  if (age.inMinutes > 0) return copy.common_time_spoken_min(age.inMinutes);
  return copy.common_time_spoken_now;
}
