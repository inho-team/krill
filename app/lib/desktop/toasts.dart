import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../model/rpc_text.dart';
import '../scm/scm_model.dart';
import '../theme/tokens.dart';
import '../widgets/icon_button.dart';
import '../widgets/status_mark.dart';

enum ToastKind { info, blocked, warning, error, success }

(String, String?, ToastKind) scmToast(
  AppLocalizations l10n,
  ScmNotice notice,
) => switch (notice) {
  ScmCommitDone(:final commit, :final warning) => (
    l10n.scm_commit_done,
    warning ?? commit['subject'] as String?,
    warning == null ? ToastKind.success : ToastKind.warning,
  ),
  ScmCheckoutDone(:final savedRef, :final warning) => (
    l10n.scm_checkout_done,
    [
      ?warning,
      if (savedRef != null) l10n.scm_detached_saved(savedRef),
    ].join('\n'),
    warning == null ? ToastKind.success : ToastKind.warning,
  ),
  ScmPushDone() => (l10n.scm_push_done, null, ToastKind.success),
  ScmPrCreated(:final pr) => (
    l10n.scm_pr_created,
    pr['title'] as String?,
    ToastKind.success,
  ),
  ScmPushRejected(:final message) => (
    l10n.scm_push_rejected,
    message,
    ToastKind.warning,
  ),
  ScmFailed(:final error) => (rpcText(l10n, error), null, ToastKind.error),
  ScmPickConflict(:final files) => (
    l10n.scm_pick_conflict,
    files.join('\n'),
    ToastKind.warning,
  ),
};

class ToastNotice {
  const ToastNotice({
    required this.id,
    required this.title,
    this.body,
    this.term,
    this.kind = ToastKind.info,
  });

  final int id;
  final String title;
  final String? body;
  final int? term;
  final ToastKind kind;

  Duration get duration => switch (kind) {
    ToastKind.error || ToastKind.warning => KrillMotion.errorToastDuration,
    _ => KrillMotion.toastDuration,
  };
}

class DesktopToasts extends StatelessWidget {
  const DesktopToasts({
    super.key,
    required this.notices,
    required this.onDismiss,
    required this.onActivate,
  });

  final List<ToastNotice> notices;
  final ValueChanged<int> onDismiss;
  final ValueChanged<int> onActivate;

  @override
  Widget build(BuildContext context) => SizedBox(
    width: KrillSizes.toast,
    child: Column(
      mainAxisSize: MainAxisSize.min,
      spacing: KrillSpace.paneGap,
      children: [
        for (final notice in notices)
          _ToastCard(
            key: ValueKey(notice.id),
            notice: notice,
            onDismiss: () => onDismiss(notice.id),
            onActivate: notice.term == null
                ? null
                : () => onActivate(notice.term!),
          ),
      ],
    ),
  );
}

class _ToastCard extends StatefulWidget {
  const _ToastCard({
    super.key,
    required this.notice,
    required this.onDismiss,
    this.onActivate,
  });

  final ToastNotice notice;
  final VoidCallback onDismiss;
  final VoidCallback? onActivate;

  @override
  State<_ToastCard> createState() => _ToastCardState();
}

class _ToastCardState extends State<_ToastCard> {
  bool _hovered = false;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final notice = widget.notice;
    return MouseRegion(
      onEnter: (_) => setState(() => _hovered = true),
      onExit: (_) => setState(() => _hovered = false),
      child: Material(
        color: KrillColors.surfacePopover,
        shape: RoundedRectangleBorder(
          borderRadius: const BorderRadius.all(
            Radius.circular(KrillRadius.row),
          ),
          side: BorderSide(
            color: _hovered
                ? KrillColors.borderControl
                : KrillColors.borderDefault,
          ),
        ),
        child: InkWell(
          onTap: widget.onActivate,
          hoverColor: Colors.transparent,
          child: Semantics(
            liveRegion: true,
            child: Padding(
              padding: const EdgeInsets.all(KrillSpace.rowX),
              child: Row(
                spacing: KrillSpace.rowGap,
                children: [
                  switch (notice.kind) {
                    ToastKind.blocked => const StatusMark(
                      AgentStatus.blocked,
                      compact: true,
                    ),
                    ToastKind.error => const Icon(
                      Icons.cancel_outlined,
                      size: KrillSizes.icon,
                      color: KrillColors.feedbackError,
                    ),
                    ToastKind.warning => const Icon(
                      Icons.warning_amber,
                      size: KrillSizes.icon,
                      color: KrillColors.feedbackWarning,
                    ),
                    ToastKind.success => const Icon(
                      Icons.check_circle_outline,
                      size: KrillSizes.icon,
                      color: KrillColors.accentBase,
                    ),
                    ToastKind.info => const Icon(
                      Icons.info_outline,
                      size: KrillSizes.icon,
                      color: KrillColors.textMuted,
                    ),
                  },
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(notice.title, style: KrillType.uiBody),
                        if (notice.body != null)
                          Text(notice.body!, style: KrillType.uiMeta),
                      ],
                    ),
                  ),
                  KrillIconButton(
                    icon: Icons.close,
                    label: l10n.d1_toast_dismiss,
                    onPressed: widget.onDismiss,
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
