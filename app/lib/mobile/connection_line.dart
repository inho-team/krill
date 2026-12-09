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
    return ColoredBox(
      key: const ValueKey('connection-line'),
      color: KrillColors.surfaceRaised,
      child: Column(
        children: [
          for (final machine in unavailable)
            Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: KrillSpace.mobileEdge,
              ),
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
                        fleet.machines[machine.id]?.phase ==
                                ConnectionPhase.connecting
                            ? '${fleet.store.nameOf(machine)} · ${copy.conn_connecting}'
                            : copy.m1_offline_title(
                                fleet.store.nameOf(machine),
                              ),
                        style: KrillType.mobileMeta,
                      ),
                    ),
                  ),
                  if (fleet.machines[machine.id]?.phase ==
                      ConnectionPhase.reconnecting)
                    IconButton(
                      tooltip: copy.conn_reconnect,
                      onPressed: fleet.machines[machine.id]?.reconnect,
                      icon: const Icon(Icons.refresh),
                    ),
                ],
              ),
            ),
        ],
      ),
    );
  }
}
