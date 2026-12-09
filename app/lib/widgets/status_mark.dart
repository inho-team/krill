import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../theme/tokens.dart';

String statusLabel(AppLocalizations l10n, AgentStatus status) =>
    switch (status) {
      AgentStatus.blocked => l10n.common_status_blocked,
      AgentStatus.done => l10n.common_status_done,
      AgentStatus.working => l10n.common_status_working,
      AgentStatus.idle => l10n.common_status_idle,
    };

Color statusColor(AgentStatus status) => switch (status) {
  AgentStatus.blocked => KrillColors.statusBlocked,
  AgentStatus.done => KrillColors.statusDone,
  AgentStatus.working => KrillColors.statusWorking,
  AgentStatus.idle => KrillColors.textMuted,
};

class StatusMark extends StatelessWidget {
  const StatusMark(
    this.status, {
    super.key,
    this.compact = false,
    this.highlighted = false,
  });

  final AgentStatus status;
  final bool compact;
  final bool highlighted;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final color = status == AgentStatus.idle && !highlighted
        ? KrillColors.statusIdle
        : statusColor(status);
    return Semantics(
      label: statusLabel(l10n, status),
      excludeSemantics: true,
      child: switch (status) {
        AgentStatus.blocked when !compact => Container(
          height: KrillSizes.statusChip,
          alignment: Alignment.center,
          padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowGap),
          decoration: const BoxDecoration(
            color: KrillColors.statusBlockedChip,
            borderRadius: BorderRadius.all(Radius.circular(KrillRadius.chip)),
          ),
          child: Text(
            l10n.common_status_blocked,
            style: KrillType.uiChip.copyWith(color: color),
          ),
        ),
        AgentStatus.blocked => SizedBox(
          width: KrillSizes.statusSlot,
          child: Text(
            '!',
            textAlign: TextAlign.center,
            style: KrillType.uiBody.copyWith(color: color),
          ),
        ),
        AgentStatus.working => const SizedBox(
          width: KrillSizes.statusSlot,
          child: Center(child: _WorkingMark()),
        ),
        AgentStatus.done || AgentStatus.idle => SizedBox(
          width: KrillSizes.statusSlot,
          height: KrillSizes.statusSlot,
          child: Center(
            child: SizedBox.square(
              dimension: KrillSizes.statusDot,
              child: DecoratedBox(
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: status == AgentStatus.done ? color : null,
                  border: status == AgentStatus.idle
                      ? Border.all(color: color, width: KrillSizes.statusStroke)
                      : null,
                ),
              ),
            ),
          ),
        ),
      },
    );
  }
}

class _WorkingMark extends StatefulWidget {
  const _WorkingMark();

  @override
  State<_WorkingMark> createState() => _WorkingMarkState();
}

class _WorkingMarkState extends State<_WorkingMark>
    with SingleTickerProviderStateMixin {
  late final AnimationController _controller = AnimationController(
    vsync: this,
    duration: KrillMotion.spinnerPeriod,
  );

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (MediaQuery.disableAnimationsOf(context)) {
      _controller.stop();
      _controller.value = 0;
    } else if (!_controller.isAnimating) {
      _controller.repeat();
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => RotationTransition(
    turns: _controller,
    child: const CustomPaint(
      size: Size.square(KrillSizes.statusRing),
      painter: _Ring(),
    ),
  );
}

class _Ring extends CustomPainter {
  const _Ring();

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = KrillColors.statusWorking
      ..strokeWidth = KrillSizes.statusStroke
      ..style = PaintingStyle.stroke;
    canvas.drawArc(
      (Offset.zero & size).deflate(KrillSizes.statusStroke),
      0,
      math.pi * 1.5,
      false,
      paint,
    );
  }

  @override
  bool shouldRepaint(covariant _Ring oldDelegate) => false;
}
