import '../l10n/app_localizations.dart';
import 'protocol.dart';

/// Reads the stable code at the start of a daemon error message.
String? rpcCode(Object error) {
  if (error is! RpcFailure) return null;
  final message = error.message;
  final separator = message.indexOf(':');
  return (separator == -1 ? message : message.substring(0, separator)).trim();
}

/// Localizes known daemon failures and preserves details for other failures.
String rpcText(AppLocalizations l10n, Object error) => switch (rpcCode(error)) {
  'wiki_forbidden' || 'bot_memory_forbidden' => l10n.review_approval_forbidden,
  'git_busy' => l10n.scm_git_busy,
  'nothing_to_commit' => l10n.scm_nothing_to_commit,
  'branch_not_pushed' => l10n.scm_branch_not_pushed,
  'operation_in_progress' => l10n.scm_operation_in_progress,
  'gh_unavailable' => l10n.scm_gh_unavailable,
  'gh_auth' => l10n.scm_gh_auth,
  'unsupported_forge' => l10n.scm_unsupported_forge,
  'wiki_batch_pending' => l10n.wiki_batch_pending,
  'wiki_branch_unknown' => l10n.wiki_branch_unknown,
  'decision_version_required' => l10n.review_decision_version_required,
  _ => switch (error) {
    RpcFailure(data: {'detail': final String detail}) => detail,
    RpcFailure(:final message) => message,
    _ => error.toString(),
  },
};
