import 'dart:async';

import 'package:flutter/foundation.dart';

import '../model/action_key.dart';
import '../model/event_filter.dart';
import '../model/protocol.dart';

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

  const factory ScmNotice.commitDone(JsonObject commit, {String? warning}) =
      ScmCommitDone;
  const factory ScmNotice.checkoutDone(String? savedRef, String? warning) =
      ScmCheckoutDone;
  const factory ScmNotice.pushDone(JsonObject outcome) = ScmPushDone;
  const factory ScmNotice.prCreated(JsonObject pr) = ScmPrCreated;
  const factory ScmNotice.pushRejected(String message) = ScmPushRejected;
  const factory ScmNotice.failed(Object error) = ScmFailed;
  const factory ScmNotice.pickConflict(List<String> files, String? current) =
      ScmPickConflict;
}

final class ScmCommitDone extends ScmNotice {
  const ScmCommitDone(this.commit, {this.warning});
  final JsonObject commit;
  final String? warning;
}

final class ScmCheckoutDone extends ScmNotice {
  const ScmCheckoutDone(this.savedRef, this.warning);
  final String? savedRef;
  final String? warning;
}

final class ScmPushDone extends ScmNotice {
  const ScmPushDone(this.outcome);
  final JsonObject outcome;
}

final class ScmPrCreated extends ScmNotice {
  const ScmPrCreated(this.pr);
  final JsonObject pr;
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
    required this.call,
    required Stream<JsonObject> raw,
    required this.path,
    Stream<void> reconnected = const Stream<void>.empty(),
  }) {
    _events = eventsOf(raw, const {'git_changed', 'git_job'}).listen(_onEvent);
    _reconnections = reconnected.listen((_) {
      _checkJob();
      unawaited(reload());
    });
    unawaited(reload());
  }

  final JsonRpc call;
  final String path;
  late final StreamSubscription<JsonObject> _events;
  late final StreamSubscription<void> _reconnections;
  final _notices = StreamController<ScmNotice>.broadcast();
  bool _disposed = false;
  bool _startingJob = false;
  bool _checkAfterStart = false;
  int _reloadGeneration = 0;
  int _branchGeneration = 0;
  bool? _hasUpstream;
  JsonObject? _status;
  JsonObject? _pr;
  List<JsonObject> _recent = const [];
  int? _runningJob;

  JsonObject? get status => _status;
  JsonObject? get pr => _pr;
  List<JsonObject> get recent => _recent;
  int? get runningJob => _runningJob;
  Stream<ScmNotice> get notices => _notices.stream;

  (Object?, Object?) get _branchKey => (_status?['root'], _status?['branch']);

  ScmActions get allowed {
    final state = _status;
    if (state == null || _disposed) return const ScmActions();
    final operation = state['operation'];
    if (operation != null) {
      return ScmActions(
        sequence: operation == 'cherry_pick' || operation == 'revert',
      );
    }
    if (_startingJob || _runningJob != null) return const ScmActions();

    final entries = (state['entries'] as List).cast<JsonObject>();
    final staged = entries.any(
      (entry) => switch (entry['index']) {
        '.' || ' ' || '?' || '!' || null => false,
        _ => true,
      },
    );
    final attached = state['branch'] != null;
    return ScmActions(
      commit: staged,
      push: attached && ((state['ahead'] as int) > 0 || _hasUpstream == false),
      checkout: true,
      pick: true,
      prCreate: attached,
    );
  }

  JsonObject get _pathParams => {'path': path};

  Future<void> reload() async {
    if (_disposed) return;
    final generation = ++_reloadGeneration;
    try {
      final next = await call('git.status', _pathParams);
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

      final branch = next['branch'] as String?;
      // Nonzero counts already establish an upstream. Zero counts are ambiguous.
      if (branch != null && (next['ahead'] != 0 || next['behind'] != 0)) {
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
    final result = await call('git.log', {..._pathParams, 'limit': 10});
    if (!_isCurrent(generation)) return;
    _recent = List.unmodifiable((result['commits'] as List).cast<JsonObject>());
    notifyListeners();
  }

  Future<void> _readUpstream(int generation, String branch) async {
    final result = await call('git.branches', _pathParams);
    if (!_isCurrent(generation)) return;
    for (final entry in (result['local'] as List).cast<JsonObject>()) {
      if (entry['name'] != branch) continue;
      _hasUpstream = entry['upstream'] != null;
      notifyListeners();
      return;
    }
  }

  Future<void> _readPr(int branchGeneration) async {
    try {
      final result = await call('git.pr', _pathParams);
      if (_disposed || _branchGeneration != branchGeneration) return;
      _pr = result['pr'] as JsonObject?;
      notifyListeners();
    } catch (error) {
      if (_branchGeneration == branchGeneration) _emit(ScmNotice.failed(error));
    }
  }

  void _onEvent(JsonObject event) {
    final root = _status?['root'];
    if (root == null || event['root'] != root) return;
    if (event['type'] == 'git_changed') {
      unawaited(reload());
    } else if (_startingJob || event['job'] == _runningJob) {
      _checkJob();
    }
  }

  void _checkJob() {
    if (_startingJob) _checkAfterStart = true;
    final job = _runningJob;
    if (job != null) unawaited(_readJob(job));
  }

  Future<JsonObject> _write(String method, JsonObject params) => callOnceJson(
    call,
    method,
    (key) => {..._pathParams, ...params, 'request_id': key.requestId},
  );

  Future<void> stage(List<String> files) =>
      _apply('git.stage', {'files': List<String>.of(files)});

  Future<void> unstage(List<String> files) =>
      _apply('git.unstage', {'files': List<String>.of(files)});

  Future<void> checkout(String branch, {bool create = false, String? start}) =>
      _apply('git.checkout', {
        'branch': branch,
        'create': create,
        'start': ?start,
      });

  Future<void> pick(List<String> commits, {required bool revert}) => _apply(
    revert ? 'git.revert' : 'git.cherry_pick',
    {'commits': List<String>.of(commits)},
  );

  Future<void> sequence(String action) =>
      _apply('git.sequence', {'action': action});

  Future<void> _apply(String method, JsonObject params) async {
    if (_disposed) return;
    try {
      final result = await _write(method, params);
      await reload();
      if (method == 'git.checkout' &&
          (result['warning'] != null || result['saved_ref'] != null)) {
        _emit(
          ScmNotice.checkoutDone(
            result['saved_ref'] as String?,
            result['warning'] as String?,
          ),
        );
      }
      if (result['kind'] == 'conflict') {
        _emit(
          ScmNotice.pickConflict(
            List.unmodifiable((result['files'] as List).cast<String>()),
            result['current'] as String?,
          ),
        );
      }
    } catch (error) {
      _emit(ScmNotice.failed(error));
    }
  }

  Future<void> commit(String message) =>
      _startJob('git.commit', {'message': message});

  Future<void> push() => _startJob('git.push', {});

  Future<void> createPr({
    required String title,
    String body = '',
    String? base,
    bool draft = false,
  }) => _startJob('git.pr_create', {
    'title': title,
    'body': body,
    'base': ?base,
    'draft': draft,
  });

  Future<void> _startJob(String method, JsonObject params) async {
    if (_disposed || _startingJob || _runningJob != null) return;
    _startingJob = true;
    notifyListeners();
    try {
      if (_disposed) return;
      final result = await _write(method, params);
      if (!_disposed) _runningJob = result['job'] as int;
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
      final result = await call('git.job', {..._pathParams, 'job': job});
      if (_disposed || _runningJob != job) return;
      if (result['root'] != _status?['root'] || result['running'] == true) {
        return;
      }

      final outcome = result['outcome'] as JsonObject;
      final jobKind = result['kind'] as String;
      final notice = _jobNotice(jobKind, outcome);
      _runningJob = null;
      if (jobKind == 'push') _hasUpstream = null;
      if (notice is ScmPrCreated && notice.pr['head'] == _status?['branch']) {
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

  ScmNotice _jobNotice(String jobKind, JsonObject outcome) {
    switch (outcome['kind']) {
      case 'commit':
        return ScmNotice.commitDone(
          outcome['commit'] as JsonObject,
          warning: outcome['warning'] as String?,
        );
      case 'push':
        return ScmNotice.pushDone(outcome);
      case 'pr_create':
        return ScmNotice.prCreated(outcome['pr'] as JsonObject);
      case 'failed':
        final code = outcome['code'] as String;
        final message = outcome['message'] as String;
        if (jobKind == 'push' &&
            code == 'git_failed' &&
            message.startsWith('rejected:')) {
          return ScmNotice.pushRejected(message);
        }
        return ScmNotice.failed(
          RpcFailure(-32000, '$code: $message', data: {'detail': message}),
        );
      default:
        return ScmNotice.failed(
          FormatException('Unknown git job outcome', outcome['kind']),
        );
    }
  }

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
