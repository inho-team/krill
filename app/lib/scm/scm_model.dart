import 'dart:async';

import 'package:flutter/foundation.dart';

import '../model/action_key.dart';
import '../model/protocol.dart';
import '../src/rust/api/git/views.dart';
import '../src/rust/api/session.dart' show Session;
import '../src/rust/api/watch/event.dart';

/// The `kind` of a push job in [GitJobView.kind].
const _pushJobKind = 'push';

/// Wraps the status read so a screen can observe its result or failure.
typedef StatusGuard = Future<GitStatusView> Function(
  Future<GitStatusView> Function() read,
);

/// The operation name the daemon uses on the wire and in the UI.
extension GitOperationName on GitOperationView {
  String get wireName => switch (this) {
    GitOperationView_CherryPick() => 'cherry_pick',
    GitOperationView_Revert() => 'revert',
    GitOperationView_Merge() => 'merge',
    GitOperationView_Rebase() => 'rebase',
    GitOperationView_Unknown(:final kind) => kind,
  };
}

class ScmActions {
  const ScmActions({
    this.commit = false,
    this.push = false,
    this.checkout = false,
    this.pick = false,
    this.prCreate = false,
    this.sequence = false,
  });

  final bool commit;
  final bool push;
  final bool checkout;
  final bool pick;
  final bool prCreate;
  final bool sequence;
}

sealed class ScmNotice {
  const ScmNotice();

  const factory ScmNotice.commitDone(JobCommitView commit, {String? warning}) =
      ScmCommitDone;
  const factory ScmNotice.checkoutDone(String? savedRef, String? warning) =
      ScmCheckoutDone;
  const factory ScmNotice.pushDone(JobOutcomeView_Push outcome) = ScmPushDone;
  const factory ScmNotice.prCreated(PullRequestView pr) = ScmPrCreated;
  const factory ScmNotice.pushRejected(String message) = ScmPushRejected;
  const factory ScmNotice.failed(Object error) = ScmFailed;
  const factory ScmNotice.pickConflict(List<String> files, String? current) =
      ScmPickConflict;
}

final class ScmCommitDone extends ScmNotice {
  const ScmCommitDone(this.commit, {this.warning});
  final JobCommitView commit;
  final String? warning;
}

final class ScmCheckoutDone extends ScmNotice {
  const ScmCheckoutDone(this.savedRef, this.warning);
  final String? savedRef;
  final String? warning;
}

final class ScmPushDone extends ScmNotice {
  const ScmPushDone(this.outcome);
  final JobOutcomeView_Push outcome;
}

final class ScmPrCreated extends ScmNotice {
  const ScmPrCreated(this.pr);
  final PullRequestView pr;
}

final class ScmPushRejected extends ScmNotice {
  const ScmPushRejected(this.message);
  final String message;
}

final class ScmFailed extends ScmNotice {
  const ScmFailed(this.error);

  /// Job failures use the same RpcFailure format as immediate RPC failures.
  final Object error;
}

final class ScmPickConflict extends ScmNotice {
  const ScmPickConflict(this.files, this.current);
  final List<String> files;
  final String? current;
}

/// Loads source control data while its view is open.
class ScmModel extends ChangeNotifier {
  ScmModel({
    required this.rpc,
    required Stream<WatchEvent> events,
    required this.path,
    Stream<void> reconnected = const Stream<void>.empty(),
    this.guardStatus,
  }) {
    _events = events.listen(_onEvent);
    _reconnections = reconnected.listen((_) {
      _checkJob();
      unawaited(reload());
    });
    unawaited(reload());
  }

  final SessionRpc rpc;
  final String path;

  /// Lets a screen observe each status read, such as to show its failure.
  final StatusGuard? guardStatus;
  late final StreamSubscription<WatchEvent> _events;
  late final StreamSubscription<void> _reconnections;
  final _notices = StreamController<ScmNotice>.broadcast();
  bool _disposed = false;
  bool _startingJob = false;
  bool _checkAfterStart = false;
  int _reloadGeneration = 0;
  int _branchGeneration = 0;
  bool? _hasUpstream;
  GitStatusView? _status;
  PullRequestView? _pr;
  List<GitCommitView> _recent = const [];
  int? _runningJob;

  GitStatusView? get status => _status;
  PullRequestView? get pr => _pr;
  List<GitCommitView> get recent => _recent;
  int? get runningJob => _runningJob;
  Stream<ScmNotice> get notices => _notices.stream;

  (String?, String?) get _branchKey => (_status?.root, _status?.branch);

  ScmActions get allowed {
    final state = _status;
    if (state == null || _disposed) return const ScmActions();
    final operation = state.operation;
    if (operation != null) {
      return ScmActions(
        sequence:
            operation is GitOperationView_CherryPick ||
            operation is GitOperationView_Revert,
      );
    }
    if (_startingJob || _runningJob != null) return const ScmActions();

    final staged = state.entries.any(
      (entry) => switch (entry.index) {
        '.' || ' ' || '?' || '!' => false,
        _ => true,
      },
    );
    final attached = state.branch != null;
    return ScmActions(
      commit: staged,
      push: attached && (state.ahead > 0 || _hasUpstream == false),
      checkout: true,
      pick: true,
      prCreate: attached,
    );
  }

  Future<GitStatusView> _readStatus() =>
      rpc((session) => session.gitStatus(path: path));

  Future<void> reload() async {
    if (_disposed) return;
    final generation = ++_reloadGeneration;
    try {
      final guard = guardStatus;
      final next = await (guard == null ? _readStatus() : guard(_readStatus));
      if (!_isCurrent(generation)) return;
      final previousBranch = _branchKey;
      _status = next;
      final branchChanged = _branchKey != previousBranch;
      if (branchChanged) {
        _branchGeneration++;
        _pr = null;
        _recent = const [];
        _hasUpstream = null;
      }

      final branch = next.branch;
      // Nonzero counts already establish an upstream. Zero counts are ambiguous.
      if (branch != null && (next.ahead != 0 || next.behind != 0)) {
        _hasUpstream = true;
      }
      notifyListeners();
      if (_disposed) return;

      await Future.wait([
        _readRecent(generation),
        if (branch != null && _hasUpstream == null)
          _readUpstream(generation, branch),
        if (branchChanged) _readPr(_branchGeneration),
      ]);
    } catch (error) {
      if (_isCurrent(generation)) _emit(ScmNotice.failed(error));
    }
  }

  bool _isCurrent(int generation) =>
      !_disposed && _reloadGeneration == generation;

  Future<void> _readRecent(int generation) async {
    final result = await rpc(
      (session) => session.gitLog(path: path, limit: 10, skip: 0),
    );
    if (!_isCurrent(generation)) return;
    _recent = List.unmodifiable(result.commits);
    notifyListeners();
  }

  Future<void> _readUpstream(int generation, String branch) async {
    final result = await rpc((session) => session.gitBranches(path: path));
    if (!_isCurrent(generation)) return;
    for (final entry in result.local) {
      if (entry.name != branch) continue;
      _hasUpstream = entry.upstream != null;
      notifyListeners();
      return;
    }
  }

  Future<void> _readPr(int branchGeneration) async {
    try {
      final result = await rpc((session) => session.gitPr(path: path));
      if (_disposed || _branchGeneration != branchGeneration) return;
      _pr = result.pr;
      notifyListeners();
    } catch (error) {
      if (_branchGeneration == branchGeneration) _emit(ScmNotice.failed(error));
    }
  }

  void _onEvent(WatchEvent event) {
    final root = _status?.root;
    if (root == null || root.isEmpty) return;
    switch (event) {
      case WatchEvent_GitChanged(root: final changed) when changed == root:
        unawaited(reload());
      case WatchEvent_GitJob(root: final changed, :final job)
          when changed == root && (_startingJob || job == _runningJob):
        _checkJob();
      default:
    }
  }

  void _checkJob() {
    if (_startingJob) _checkAfterStart = true;
    final job = _runningJob;
    if (job != null) unawaited(_readJob(job));
  }

  /// Sends a write with one request id, retrying an unavailable link once.
  Future<T> _write<T>(Future<T> Function(Session, String requestId) send) =>
      callOnce<T>(rpc, (session, key) => send(session, key.requestId));

  Future<void> stage(List<String> files) => _apply(
    (session, id) =>
        session.gitStage(path: path, files: List.of(files), requestId: id),
  );

  Future<void> unstage(List<String> files) => _apply(
    (session, id) =>
        session.gitUnstage(path: path, files: List.of(files), requestId: id),
  );

  Future<void> checkout(String branch, {bool create = false, String? start}) =>
      _apply(
        (session, id) => session.gitCheckout(
          path: path,
          branch: branch,
          create: create,
          start: start,
          requestId: id,
        ),
      );

  Future<void> pick(List<String> commits, {required bool revert}) => _apply(
    (session, id) => revert
        ? session.gitRevert(
            path: path,
            commits: List.of(commits),
            requestId: id,
          )
        : session.gitCherryPick(
            path: path,
            commits: List.of(commits),
            requestId: id,
          ),
  );

  Future<void> sequence(String action) => _apply(
    (session, id) =>
        session.gitSequence(path: path, action: action, requestId: id),
  );

  Future<void> _apply(
    Future<Object?> Function(Session, String requestId) send,
  ) async {
    if (_disposed) return;
    try {
      final result = await _write(send);
      await reload();
      switch (result) {
        case CheckoutView(:final warning, :final savedRef)
            when warning != null || savedRef != null:
          _emit(ScmNotice.checkoutDone(savedRef, warning));
        case PickOutcomeView_Conflict(:final files, :final current):
          _emit(ScmNotice.pickConflict(List.unmodifiable(files), current));
        default:
          break;
      }
    } catch (error) {
      _emit(ScmNotice.failed(error));
    }
  }

  Future<void> commit(String message) => _startJob(
    (session, id) =>
        session.gitCommit(path: path, message: message, requestId: id),
  );

  Future<void> push() =>
      _startJob((session, id) => session.gitPush(path: path, requestId: id));

  Future<void> createPr({
    required String title,
    String body = '',
    String? base,
    bool draft = false,
  }) => _startJob(
    (session, id) => session.gitPrCreate(
      path: path,
      title: title,
      body: body,
      base: base,
      draft: draft,
      requestId: id,
    ),
  );

  Future<void> _startJob(
    Future<JobStartedView> Function(Session, String requestId) send,
  ) async {
    if (_disposed || _startingJob || _runningJob != null) return;
    _startingJob = true;
    notifyListeners();
    try {
      if (_disposed) return;
      final started = await _write(send);
      if (!_disposed) _runningJob = started.job;
    } catch (error) {
      _emit(ScmNotice.failed(error));
    } finally {
      _startingJob = false;
      if (!_disposed) {
        // A fast job can finish before the start response arrives.
        if (_checkAfterStart) _checkJob();
        _checkAfterStart = false;
        notifyListeners();
      }
    }
  }

  Future<void> _readJob(int job) async {
    try {
      final result = await rpc(
        (session) => session.gitJob(path: path, job: job),
      );
      if (_disposed || _runningJob != job) return;
      if (result.root != _status?.root || result.running) return;

      final outcome = result.outcome;
      if (outcome == null) {
        throw const FormatException('Finished git job has no outcome');
      }
      final notice = _jobNotice(result.kind, outcome);
      _runningJob = null;
      if (result.kind == _pushJobKind) _hasUpstream = null;
      if (notice is ScmPrCreated && notice.pr.head == _status?.branch) {
        _pr = notice.pr;
      }
      notifyListeners();
      _emit(notice);
      await reload();
    } catch (error) {
      if (_disposed || _runningJob != job) return;
      // A disconnected job may still complete on the daemon.
      if (error is RpcFailure && error.code == -32004) return;
      _runningJob = null;
      notifyListeners();
      _emit(ScmNotice.failed(error));
    }
  }

  ScmNotice _jobNotice(String jobKind, JobOutcomeView outcome) =>
      switch (outcome) {
        JobOutcomeView_Commit(:final commit, :final warning) =>
          ScmNotice.commitDone(commit, warning: warning),
        final JobOutcomeView_Push push => ScmNotice.pushDone(push),
        JobOutcomeView_PrCreate(:final pr) => ScmNotice.prCreated(pr),
        JobOutcomeView_Failed(:final code, :final message) =>
          jobKind == _pushJobKind &&
                  code == 'git_failed' &&
                  message.startsWith('rejected:')
              ? ScmNotice.pushRejected(message)
              : ScmNotice.failed(
                  RpcFailure(
                    -32000,
                    '$code: $message',
                    data: {'detail': message},
                  ),
                ),
        JobOutcomeView_Unknown(:final kind) => ScmNotice.failed(
          FormatException('Unknown git job outcome', kind),
        ),
      };

  void _emit(ScmNotice notice) {
    if (!_disposed) _notices.add(notice);
  }

  @override
  void dispose() {
    _disposed = true;
    unawaited(_events.cancel());
    unawaited(_reconnections.cancel());
    unawaited(_notices.close());
    super.dispose();
  }
}
