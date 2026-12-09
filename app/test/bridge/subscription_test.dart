import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/bridge/subscription.dart';
import 'package:krill_app/src/rust/api/session.dart';

void main() {
  test('subscription_reads_only_on_demand_and_closes_on_cancel', () async {
    final wire = _Subscription();
    final lines = <String>[];
    final stream = subscriptionLines(() async => wire).listen(lines.add);
    await _tick();
    expect(wire.reads, 1);

    stream.pause();
    wire.pending.complete('snapshot');
    await _tick();
    expect(wire.reads, 1);
    expect(lines, isEmpty);

    stream.resume();
    await _tick();
    expect(lines, ['snapshot']);
    expect(wire.reads, 2);

    await stream.cancel();
    expect(wire.closes, 1);
    expect(wire.disposed, isTrue);
  });

  test('subscription_cancel_during_open_closes_without_reading', () async {
    final opening = Completer<Subscription>();
    final stream = subscriptionLines(() => opening.future).listen((_) {
      fail('a cancelled listener must never receive a line');
    });
    final cancelled = stream.cancel();
    final wire = _Subscription();
    opening.complete(wire);
    await cancelled;
    expect(wire.reads, 0);
    expect(wire.closes, 1);
    expect(wire.disposed, isTrue);
  });
}

Future<void> _tick() => Future<void>.delayed(Duration.zero);

class _Subscription implements Subscription {
  int reads = 0;
  int closes = 0;
  bool disposed = false;
  late Completer<String> pending;

  @override
  Future<String> next() {
    reads++;
    pending = Completer<String>();
    return pending.future;
  }

  @override
  Future<void> close() async {
    closes++;
    if (reads > 0 && !pending.isCompleted) {
      pending.completeError(StateError('closed'));
    }
  }

  @override
  void dispose() => disposed = true;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
