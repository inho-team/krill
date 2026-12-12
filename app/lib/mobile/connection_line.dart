import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/machine_state.dart';
import '../theme/tokens.dart';
import 'fleet.dart';

class ConnectionLine extends StatelessWidget {
  const ConnectionLine({super.key, required this.fleet, this.machineId});

  final Fleet fleet;
  final String? machineId;

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final unavailable = fleet.store.machines.where(
      (machine) =>
          (machineId == null || machine.id == machineId) &&
          !fleet.online(machine.id),
    );
    if (unavailable.isEmpty) return const SizedBox.shrink();
    final states = fleet.machines;
    return ColoredBox(
      key: const ValueKey('connection-line'),
      color: KrillColors.surfaceRaised,
      child: Column(
        children: [
          for (final machine in unavailable)
            _machineLine(copy, states[machine.id], fleet.store.nameOf(machine)),
        ],
      ),
    );
  }

  Widget _machineLine(AppLocalizations copy, MachineState? state, String name) {
    final waiting = state?.waitingToRetry ?? false;
    final status = switch (state?.phase) {
      _ when waiting => copy.conn_waiting_to_retry,
      ConnectionPhase.connecting => copy.conn_connecting,
      ConnectionPhase.reconnecting => copy.conn_reconnecting,
      _ => null,
    };
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: KrillSpace.mobileEdge),
      child: Row(
        children: [
          const Icon(
            Icons.warning_amber_rounded,
            color: KrillColors.feedbackWarning,
          ),
          const SizedBox(width: 8),
          Expanded(
            child: Semantics(
              liveRegion: true,
              child: Text(
                status == null
                    ? copy.m1_offline_title(name)
                    : '$name · $status',
                style: KrillType.mobileMeta,
              ),
            ),
          ),
          if (waiting)
            IconButton(
              tooltip: copy.conn_reconnect,
              onPressed: state!.reconnect,
              icon: const Icon(Icons.refresh),
            ),
        ],
      ),
    );
  }
}
