import 'dart:async';

import 'package:krill_app/src/rust/api/session.dart';

/// A [Session] that answers typed calls from registered replies.
///
/// Register a reply with the member symbol and the Dart type the call
/// returns, for example `reply<ChatPageView>(#chatHistory, (_) => page)`.
/// An answer may return a future. One that returns an [Exception] makes the
/// call throw it.
class FakeSession implements Session {
  final calls = <Invocation>[];
  final _answers = <Symbol, Future<Object?> Function(Invocation)>{};
  bool disposed = false;

  void reply<T>(Symbol member, Object? Function(Invocation call) answer) {
    // `noSuchMethod` results are cast to the declared type, so the future
    // must be created with the member's exact result type.
    _answers[member] = (call) => Future<T>.sync(() async {
      final Object? result = await (answer(call) as FutureOr<Object?>);
      if (result is Exception) throw result;
      return result as T;
    });
  }

  @override
  void dispose() => disposed = true;

  @override
  dynamic noSuchMethod(Invocation invocation) {
    calls.add(invocation);
    final answer = _answers[invocation.memberName];
    if (answer == null) {
      throw StateError('No reply for ${invocation.memberName}');
    }
    return answer(invocation);
  }
}
