import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/scm/scm_model.dart';
import 'package:krill_app/src/rust/api/git/views.dart';

import '../support/fake_scm.dart';

const root = '/repo';
const path = '/repo/nested';
const job = 7;
final staged = entryView('한글 파일', 'M', '.');
final commitData = commitView('abcd1234', short: 'abcd', time: 0);
final prData = prView(number: 41, title: 'Changes', head: 'feature');

void main() {
  late FakeScm scm;
  late StreamController<void> reconnected;
  late ScmModel model;
  late String? upstream;
  var disposed = false;

  GitBranchesView branchesFor(GitStatusView status) => GitBranchesView(
    current: status.branch,
    local: [
      LocalBranchView(
        name: status.branch ?? '',
        upstream: upstream,
        worktree: root,
      ),
    ],
    remote: const ['origin/feature'],
  );

  setUp(() {
    scm = FakeScm();
    reconnected = StreamController.broadcast();
    disposed = false;
    upstream = 'origin/feature';
    scm.status = statusView(branch: 'feature', ahead: 1, entries: [staged]);
    scm.pr = prData;
    scm.commits = [commitData];
    scm.session
      ..reply<GitBranchesView>(#gitBranches, (_) => branchesFor(scm.status))
      ..reply<JobStartedView>(#gitCommit, (_) => const JobStartedView(job: job))
      ..reply<JobStartedView>(#gitPush, (_) => const JobStartedView(job: job));
  });

  Future<void> open({SessionRpc? rpc}) async {
    model = ScmModel(
      rpc: rpc ?? scm.rpc,
      events: scm.events.stream,
      path: path,
      reconnected: reconnected.stream,
    );
    await pumpEventQueue();
  }

  tearDown(() async {
    if (!disposed) model.dispose();
    await scm.dispose();
    await reconnected.close();
  });

  GitJobView finished(String kind, JobOutcomeView outcome) =>
      GitJobView(root: root, running: false, kind: kind, outcome: outcome);

  void emitJob({String repository = root}) =>
      scm.emit('git_job', repository, job: job);

  List<bool> normalWrites(ScmActions actions) => [
    actions.commit,
    actions.push,
    actions.checkout,
    actions.pick,
    actions.prCreate,
  ];

  test('cherry_pick_in_progress_allows_only_sequence_and_stage', () async {
    scm.status = statusView(
      ahead: 1,
      entries: [staged],
      operation: const GitOperationView.cherryPick(),
    );
    await open();

    expect(normalWrites(model.allowed), everyElement(isFalse));
    expect(model.allowed.sequence, isTrue);
    await model.stage(['한글 파일']);
    await model.unstage(['한글 파일']);
    expect(scm.calls(#gitStage).single[#files], ['한글 파일']);
    expect(scm.calls(#gitUnstage).single[#files], ['한글 파일']);
  });

  test('merge_in_progress_disables_sequence', () async {
    scm.status = statusView(operation: const GitOperationView.merge());
    await open();

    expect(normalWrites(model.allowed), everyElement(isFalse));
    expect(model.allowed.sequence, isFalse);
  });

  test('unknown_operation_disables_sequence', () async {
    scm.status = statusView(
      operation: const GitOperationView.unknown(kind: 'bisect'),
    );
    await open();

    expect(normalWrites(model.allowed), everyElement(isFalse));
    expect(model.allowed.sequence, isFalse);
  });

  test('empty_stage_disables_commit', () async {
    scm.status = statusView(
      entries: [
        entryView('unstaged', '.', 'M'),
        entryView('untracked', '?', '?'),
      ],
    );
    await open();

    expect(model.allowed.commit, isFalse);
  });

  test('commit_job_result_arrives_by_event', () async {
    scm.session.reply<GitJobView>(
      #gitJob,
      (_) => finished(
        'commit',
        JobOutcomeView.commit(
          commit: JobCommitView(
            hash: commitData.hash,
            short: commitData.short,
            subject: 'Save changes',
          ),
        ),
      ),
    );
    await open();
    final notice = model.notices.first;

    await model.commit('Save changes');
    expect(model.runningJob, job);
    emitJob();

    expect(
      await notice,
      isA<ScmCommitDone>().having(
        (result) => result.commit.subject,
        'subject',
        'Save changes',
      ),
    );
    expect(model.runningJob, isNull);
    expect(scm.calls(#gitJob), [
      {#path: path, #job: job},
    ]);
  });

  test('job_result_read_after_reconnect', () async {
    scm.session.reply<GitJobView>(
      #gitJob,
      (_) => finished(
        'commit',
        const JobOutcomeView.commit(
          commit: JobCommitView(hash: 'abcd1234', short: 'abcd'),
        ),
      ),
    );
    await open();
    final notice = model.notices.first;
    await model.commit('Save changes');

    reconnected.add(null);

    expect(await notice, isA<ScmCommitDone>());
    expect(model.runningJob, isNull);
  });

  test('push_rejected_notice', () async {
    scm.session.reply<GitJobView>(
      #gitJob,
      (_) => finished(
        'push',
        const JobOutcomeView.failed(
          code: 'git_failed',
          message: 'rejected: non-fast-forward',
        ),
      ),
    );
    await open();
    final notice = model.notices.first;

    await model.push();
    emitJob();

    expect(
      await notice,
      isA<ScmPushRejected>().having(
        (result) => result.message,
        'message',
        'rejected: non-fast-forward',
      ),
    );
  });

  test('unknown_job_outcome_is_reported_as_failure', () async {
    scm.session.reply<GitJobView>(
      #gitJob,
      (_) => finished('commit', const JobOutcomeView.unknown(kind: 'rebase')),
    );
    await open();
    final notice = model.notices.first;

    await model.commit('Save changes');
    emitJob();

    expect(
      await notice,
      isA<ScmFailed>().having(
        (result) => result.error,
        'error',
        isA<FormatException>(),
      ),
    );
    expect(model.runningJob, isNull);
  });

  test('ignores_events_for_other_roots', () async {
    await open();
    await model.commit('Save changes');
    final loaded = scm.calls(#gitStatus).length;

    emitJob(repository: '/other');
    scm.emit('git_changed', '/other');
    await pumpEventQueue();

    expect(scm.calls(#gitJob), isEmpty);
    expect(scm.calls(#gitStatus), hasLength(loaded));
    scm.emit('git_changed', root);
    await pumpEventQueue();
    expect(scm.calls(#gitStatus), hasLength(loaded + 1));
  });

  test('retry_uses_same_request_id', () async {
    var attempts = 0;
    scm.session.reply<void>(#gitStage, (_) {
      if (attempts++ == 0) return const RpcFailure(-32004, 'unavailable');
      return null;
    });
    await open();

    await model.stage(['한글 파일']);
    await model.stage(['한글 파일']);

    final requests = scm.calls(#gitStage);
    expect(requests, hasLength(3));
    expect(requests[0], requests[1]);
    expect(
      requests[0][#requestId],
      isA<String>().having((id) => id.isNotEmpty, 'nonempty', isTrue),
    );
    expect(requests[2][#requestId], isNot(requests[0][#requestId]));
  });

  test('stage_failure_is_reported_as_notice', () async {
    scm.session.reply<void>(#gitStage, (_) => const RpcFailure(-32000, 'nope'));
    await open();
    final notice = model.notices.first;

    await model.stage(['한글 파일']);

    expect(await notice, isA<ScmFailed>());
  });

  test('pr_loaded_once_on_open', () async {
    await open();
    expect(model.pr, prData);
    expect(model.recent, [commitData]);
    expect(scm.calls(#gitLog).single, {
      #path: path,
      #limit: 10,
      #skip: null,
      #rev: null,
    });

    await model.reload();
    scm.emit('git_changed', root);
    await pumpEventQueue();

    expect(scm.calls(#gitPr), [
      {#path: path},
    ]);
  });

  test('pr_reloaded_after_branch_change', () async {
    final otherPr = prView(head: 'other', number: 42);
    scm.session
      ..reply<GitPrView>(
        #gitPr,
        (_) => GitPrView(pr: scm.status.branch == 'feature' ? prData : otherPr),
      )
      ..reply<CheckoutView>(#gitCheckout, (call) {
        scm.status = statusView(
          branch: call.namedArguments[#branch] as String,
          ahead: 1,
          entries: [staged],
        );
        return const CheckoutView();
      });
    await open();
    expect(model.pr, prData);

    await model.checkout('other');
    expect(model.pr, otherPr);
    await model.reload();

    expect(scm.calls(#gitPr), hasLength(2));
  });

  test('checkout_with_warning_or_saved_ref_emits_notice', () async {
    scm.session.reply<CheckoutView>(
      #gitCheckout,
      (_) => const CheckoutView(warning: 'hook failed', savedRef: 'refs/saved'),
    );
    await open();
    final notice = model.notices.first;

    await model.checkout('other');

    expect(
      await notice,
      isA<ScmCheckoutDone>()
          .having((result) => result.warning, 'warning', 'hook failed')
          .having((result) => result.savedRef, 'savedRef', 'refs/saved'),
    );
    expect(scm.calls(#gitCheckout).single[#create], isFalse);
  });

  test('plain_checkout_emits_no_notice', () async {
    scm.session.reply<CheckoutView>(#gitCheckout, (_) => const CheckoutView());
    await open();
    final notices = <ScmNotice>[];
    model.notices.listen(notices.add);

    await model.checkout('other', create: true, start: 'main');
    await pumpEventQueue();

    expect(notices, isEmpty);
    expect(scm.calls(#gitCheckout).single[#start], 'main');
  });

  test('detached_head_disables_push', () async {
    scm.status = statusView(branch: null, entries: [staged]);
    await open();

    expect(model.allowed.push, isFalse);
  });

  test('dispose_cancels_subscriptions', () async {
    await open();
    final noticesClosed = expectLater(model.notices, emitsDone);

    model.dispose();
    disposed = true;

    expect(scm.events.hasListener, isFalse);
    expect(reconnected.hasListener, isFalse);
    await noticesClosed;
  });

  test('zero_ahead_push_depends_on_upstream', () async {
    scm.status = statusView(entries: [staged]);
    await open();
    expect(model.allowed.push, isFalse);

    upstream = null;
    scm.status = statusView(branch: 'other', entries: [staged]);
    await model.reload();

    expect(model.allowed.push, isTrue);
  });

  test('upstream_checked_once_per_branch', () async {
    scm.status = statusView(entries: [staged]);
    upstream = null;
    scm.session.reply<GitJobView>(
      #gitJob,
      (_) => finished(
        'push',
        const JobOutcomeView.push(
          remote: 'origin',
          branch: 'other',
          newId: 'abcd',
          created: true,
        ),
      ),
    );
    await open();

    scm.emit('git_changed', root);
    await pumpEventQueue();
    expect(scm.calls(#gitBranches), hasLength(1));
    expect(model.allowed.push, isTrue);

    scm.status = statusView(branch: 'other', entries: [staged]);
    await model.reload();
    expect(scm.calls(#gitBranches), hasLength(2));
    await model.push();
    upstream = 'origin/other';
    emitJob();
    scm.emit('git_changed', root);
    await pumpEventQueue();
    await model.reload();

    expect(scm.calls(#gitBranches), hasLength(3));
    expect(model.allowed.push, isFalse);
  });

  test('job_event_before_start_reply_is_not_lost', () async {
    final start = Completer<JobStartedView>();
    scm.session
      ..reply<GitJobView>(
        #gitJob,
        (_) => finished(
          'commit',
          const JobOutcomeView.commit(
            commit: JobCommitView(hash: 'abcd1234', short: 'abcd'),
          ),
        ),
      )
      ..reply<JobStartedView>(#gitCommit, (_) => start.future);
    await open();
    final notice = model.notices.first;
    final pending = model.commit('Save changes');
    emitJob();
    await pumpEventQueue();

    start.complete(const JobStartedView(job: job));
    await pending;

    expect(await notice, isA<ScmCommitDone>());
    expect(model.runningJob, isNull);
  });

  test('pick_conflict_reports_files_and_updates_allowed_actions', () async {
    scm.session.reply<PickOutcomeView>(#gitCherryPick, (_) {
      scm.status = statusView(
        ahead: 1,
        entries: [staged],
        operation: const GitOperationView.cherryPick(),
        conflicts: ['한글 파일'],
      );
      return const PickOutcomeView.conflict(files: ['한글 파일'], current: 'abcd');
    });
    await open();
    final notice = model.notices.first;

    await model.pick(['abcd'], revert: false);

    expect(
      await notice,
      isA<ScmPickConflict>().having((result) => result.files, 'files', [
        '한글 파일',
      ]),
    );
    expect(model.allowed.sequence, isTrue);
    expect(scm.calls(#gitCherryPick).single[#commits], ['abcd']);
  });

  test('pick_done_and_unknown_outcomes_emit_no_notice', () async {
    scm.session
      ..reply<PickOutcomeView>(
        #gitCherryPick,
        (_) => const PickOutcomeView.done(head: 'abcd'),
      )
      ..reply<PickOutcomeView>(
        #gitRevert,
        (_) => const PickOutcomeView.unknown(kind: 'future'),
      );
    await open();
    final notices = <ScmNotice>[];
    model.notices.listen(notices.add);

    await model.pick(['abcd'], revert: false);
    await model.pick(['abcd'], revert: true);
    await pumpEventQueue();

    expect(notices, isEmpty);
    expect(scm.calls(#gitRevert).single[#commits], ['abcd']);
  });
}
