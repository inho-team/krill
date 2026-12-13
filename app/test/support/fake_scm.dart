import 'dart:async';

import 'package:krill_app/src/rust/api/git/views.dart';
import 'package:krill_app/src/rust/api/session.dart';
import 'package:krill_app/src/rust/api/watch/event.dart';

import 'fake_session.dart';

GitEntryView entryView(String path, String index, String worktree) =>
    GitEntryView(path: path, index: index, worktree: worktree);

GitStatusView statusView({
  String root = '/repo',
  String? branch = 'feature',
  int ahead = 0,
  int behind = 0,
  List<GitEntryView> entries = const [],
  bool truncated = false,
  GitOperationView? operation,
  List<String> conflicts = const [],
}) => GitStatusView(
  root: root,
  branch: branch,
  ahead: ahead,
  behind: behind,
  entries: entries,
  truncated: truncated,
  operation: operation,
  conflicts: conflicts,
);

GitCommitView commitView(
  String hash, {
  String? short,
  String subject = 'Save changes',
  String author = 'Kim',
  int time = 0,
}) => GitCommitView(
  hash: hash,
  short: short ?? hash,
  subject: subject,
  author: author,
  time: time,
);

PullRequestView prView({
  int number = 41,
  String state = 'OPEN',
  String url = 'https://github.com/example/repo/pull/41',
  String head = 'feature',
  String? title = 'Changes',
  bool draft = false,
}) => PullRequestView(
  number: number,
  url: url,
  state: state,
  title: title,
  draft: draft,
  head: head,
);

/// A scripted git daemon: typed replies on a [FakeSession] plus raw events.
///
/// Tests change [status], [commits], [pr] and [branches] to change what the
/// next read returns, and add their own `session.reply` for writes.
class FakeScm {
  FakeScm() {
    session
      ..reply<GitStatusView>(#gitStatus, (_) => status)
      ..reply<GitPrView>(#gitPr, (_) => GitPrView(pr: pr))
      ..reply<GitLogPageView>(#gitLog, (_) => GitLogPageView(commits: commits))
      ..reply<GitBranchesView>(#gitBranches, (_) => branches)
      ..reply<void>(#gitStage, (_) => null)
      ..reply<void>(#gitUnstage, (_) => null);
  }

  final session = FakeSession();
  final events = StreamController<WatchEvent>.broadcast();
  GitStatusView status = statusView();
  PullRequestView? pr;
  List<GitCommitView> commits = [];
  GitBranchesView branches = const GitBranchesView(local: [], remote: []);

  Future<T> rpc<T>(Future<T> Function(Session session) body) => body(session);

  /// Named arguments of every call to [member], oldest first.
  List<Map<Symbol, dynamic>> calls(Symbol member) => [
    for (final call in session.calls)
      if (call.memberName == member) call.namedArguments,
  ];

  void emit(String type, String root, {int? job}) => events.add(switch (type) {
    'git_changed' => WatchEvent.gitChanged(root: root),
    'git_job' => WatchEvent.gitJob(root: root, job: job),
    _ => throw ArgumentError.value(type, 'type'),
  });

  Future<void> dispose() => events.close();
}
