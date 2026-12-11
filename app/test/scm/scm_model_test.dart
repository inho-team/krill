import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/scm/scm_model.dart';

import '../support/fake_rpc.dart';

const root = '/repo';
const path = '/repo/nested';
const job = 7;
const staged = {
  'path': '한글 파일',
  'index': 'M',
  'worktree': '.',
  'orig_path': null,
};
const commitData = {
  'hash': 'abcd1234',
  'short': 'abcd',
  'subject': 'Save changes',
  'author': 'Kim',
  'time': 0,
  'parents': <String>[],
};
const prData = {
  'number': 41,
  'url': 'https://github.com/example/repo/pull/41',
  'state': 'OPEN',
  'title': 'Changes',
  'draft': false,
  'base': 'main',
  'head': 'feature',
};

void main() {
  late FakeRpc rpc;
  late StreamController<void> reconnected;
  late ScmModel model;
  late JsonObject status;
  late String? upstream;
  var disposed = false;

  setUp(() {
    rpc = FakeRpc();
    reconnected = StreamController.broadcast();
    disposed = false;
    upstream = 'origin/feature';
    status = {
      'root': root,
      'branch': 'feature',
      'ahead': 1,
      'behind': 0,
      'entries': [staged],
      'truncated': false,
    };
    rpc.reply('git.status', (_) => status);
    rpc.reply('git.pr', (_) => {'pr': prData});
    rpc.reply(
      'git.log',
      (_) => {
        'commits': [commitData],
      },
    );
    rpc.reply(
      'git.branches',
      (_) => {
        'current': status['branch'],
        'local': [
          {
            'name': status['branch'],
            'upstream': upstream,
            'ahead': status['ahead'],
            'behind': status['behind'],
            'worktree': root,
          },
        ],
        'remote': ['origin/feature'],
      },
    );
    rpc.reply('git.stage', (_) => <String, Object?>{});
    rpc.reply('git.unstage', (_) => <String, Object?>{});
    rpc.reply('git.commit', (_) => {'job': job});
    rpc.reply('git.push', (_) => {'job': job});
  });

  Future<void> open({JsonRpc? call}) async {
    model = ScmModel(
      call: call ?? rpc.call,
      raw: rpc.events.stream,
      path: path,
      reconnected: reconnected.stream,
    );
    await pumpEventQueue();
  }

  tearDown(() async {
    if (!disposed) model.dispose();
    await rpc.events.close();
    await reconnected.close();
  });

  List<JsonObject> calls(String method) => [
    for (final (name, params) in rpc.calls)
      if (name == method) params,
  ];

  JsonObject finished(String kind, JsonObject outcome) => {
    'job': job,
    'root': root,
    'kind': kind,
    'running': false,
    'outcome': outcome,
  };

  void emitJob({String repository = root}) {
    rpc.events.add({'type': 'git_job', 'job': job, 'root': repository});
  }

  List<bool> normalWrites(ScmActions actions) => [
    actions.commit,
    actions.push,
    actions.checkout,
    actions.pick,
    actions.prCreate,
  ];

  test('cherry_pick_in_progress_allows_only_sequence_and_stage', () async {
    status['operation'] = 'cherry_pick';
    await open();

    expect(normalWrites(model.allowed), everyElement(isFalse));
    expect(model.allowed.sequence, isTrue);
    await model.stage(['한글 파일']);
    await model.unstage(['한글 파일']);
    expect(calls('git.stage').single['files'], ['한글 파일']);
    expect(calls('git.unstage').single['files'], ['한글 파일']);
  });

  test('merge_in_progress_disables_sequence', () async {
    status['operation'] = 'merge';
    await open();

    expect(normalWrites(model.allowed), everyElement(isFalse));
    expect(model.allowed.sequence, isFalse);
  });

  test('empty_stage_disables_commit', () async {
    status['entries'] = [
      {'path': 'unstaged', 'index': '.', 'worktree': 'M', 'orig_path': null},
      {'path': 'untracked', 'index': '?', 'worktree': '?', 'orig_path': null},
    ];
    await open();

    expect(model.allowed.commit, isFalse);
  });

  test('commit_job_result_arrives_by_event', () async {
    rpc.reply(
      'git.job',
      (_) => finished('commit', {'kind': 'commit', 'commit': commitData}),
    );
    await open();
    final notice = model.notices.first;

    await model.commit('Save changes');
    expect(model.runningJob, job);
    emitJob();

    expect(
      await notice,
      isA<ScmCommitDone>().having(
        (result) => result.commit,
        'commit',
        commitData,
      ),
    );
    expect(model.runningJob, isNull);
    expect(calls('git.job'), [
      {'path': path, 'job': job},
    ]);
  });

  test('job_result_read_after_reconnect', () async {
    rpc.reply(
      'git.job',
      (_) => finished('commit', {'kind': 'commit', 'commit': commitData}),
    );
    await open();
    final notice = model.notices.first;
    await model.commit('Save changes');

    reconnected.add(null);

    expect(await notice, isA<ScmCommitDone>());
    expect(model.runningJob, isNull);
  });

  test('push_rejected_notice', () async {
    rpc.reply(
      'git.job',
      (_) => finished('push', {
        'kind': 'failed',
        'code': 'git_failed',
        'message': 'rejected: non-fast-forward',
      }),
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

  test('ignores_events_for_other_roots', () async {
    await open();
    await model.commit('Save changes');
    final loaded = calls('git.status').length;

    emitJob(repository: '/other');
    rpc.events.add({'type': 'git_changed', 'root': '/other'});
    await pumpEventQueue();

    expect(calls('git.job'), isEmpty);
    expect(calls('git.status'), hasLength(loaded));
    rpc.events.add({'type': 'git_changed', 'root': root});
    await pumpEventQueue();
    expect(calls('git.status'), hasLength(loaded + 1));
  });

  test('retry_uses_same_request_id', () async {
    var attempts = 0;
    rpc.reply('git.stage', (_) {
      if (attempts++ == 0) return const RpcFailure(-32004, 'unavailable');
      return <String, Object?>{};
    });
    await open();

    await model.stage(['한글 파일']);
    await model.stage(['한글 파일']);

    final requests = calls('git.stage');
    expect(requests, hasLength(3));
    expect(requests[0], requests[1]);
    expect(
      requests[0]['request_id'],
      isA<String>().having((id) => id.isNotEmpty, 'nonempty', isTrue),
    );
    expect(requests[2]['request_id'], isNot(requests[0]['request_id']));
  });

  test('pr_loaded_once_on_open', () async {
    await open();
    expect(model.pr, prData);
    expect(model.recent, [commitData]);
    expect(calls('git.log').single, {'path': path, 'limit': 10});

    await model.reload();
    rpc.events.add({'type': 'git_changed', 'root': root});
    await pumpEventQueue();

    expect(calls('git.pr'), [
      {'path': path},
    ]);
  });

  test('pr_reloaded_after_branch_change', () async {
    final otherPr = {...prData, 'head': 'other', 'number': 42};
    rpc.reply(
      'git.pr',
      (_) => {'pr': status['branch'] == 'feature' ? prData : otherPr},
    );
    rpc.reply('git.checkout', (params) {
      status = {...status, 'branch': params['branch']};
      return {'branch': params['branch'], 'head': 'abcd'};
    });
    await open();
    expect(model.pr, prData);

    await model.checkout('other');
    expect(model.pr, otherPr);
    await model.reload();

    expect(calls('git.pr'), hasLength(2));
  });

  test('detached_head_disables_push', () async {
    status['branch'] = null;
    await open();

    expect(model.allowed.push, isFalse);
  });

  test('dispose_cancels_subscriptions', () async {
    await open();
    final noticesClosed = expectLater(model.notices, emitsDone);

    model.dispose();
    disposed = true;

    expect(rpc.events.hasListener, isFalse);
    expect(reconnected.hasListener, isFalse);
    await noticesClosed;
  });

  test('zero_ahead_push_depends_on_upstream', () async {
    status['ahead'] = 0;
    await open();
    expect(model.allowed.push, isFalse);

    upstream = null;
    status = {...status, 'branch': 'other'};
    await model.reload();

    expect(model.allowed.push, isTrue);
  });

  test('upstream_checked_once_per_branch', () async {
    status['ahead'] = 0;
    upstream = null;
    rpc.reply(
      'git.job',
      (_) => finished('push', {
        'kind': 'push',
        'remote': 'origin',
        'branch': 'other',
        'old': null,
        'new': 'abcd',
        'created': true,
      }),
    );
    await open();

    rpc.events.add({'type': 'git_changed', 'root': root});
    await pumpEventQueue();
    expect(calls('git.branches'), hasLength(1));
    expect(model.allowed.push, isTrue);

    status = {...status, 'branch': 'other'};
    await model.reload();
    expect(calls('git.branches'), hasLength(2));
    await model.push();
    upstream = 'origin/other';
    emitJob();
    rpc.events.add({'type': 'git_changed', 'root': root});
    await pumpEventQueue();
    await model.reload();

    expect(calls('git.branches'), hasLength(3));
    expect(model.allowed.push, isFalse);
  });

  test('job_event_before_start_reply_is_not_lost', () async {
    final start = Completer<JsonObject>();
    rpc.reply(
      'git.job',
      (_) => finished('commit', {'kind': 'commit', 'commit': commitData}),
    );
    await open(
      call: (method, params) =>
          method == 'git.commit' ? start.future : rpc.call(method, params),
    );
    final notice = model.notices.first;
    final pending = model.commit('Save changes');
    emitJob();
    await pumpEventQueue();

    start.complete({'job': job});
    await pending;

    expect(await notice, isA<ScmCommitDone>());
    expect(model.runningJob, isNull);
  });

  test('pick_conflict_reports_files_and_updates_allowed_actions', () async {
    rpc.reply('git.cherry_pick', (_) {
      status['operation'] = 'cherry_pick';
      status['conflicts'] = ['한글 파일'];
      return {
        'kind': 'conflict',
        'files': ['한글 파일'],
        'current': 'abcd',
      };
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
    expect(calls('git.cherry_pick').single['commits'], ['abcd']);
  });
}
