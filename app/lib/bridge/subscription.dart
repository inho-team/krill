import 'dart:async';

import '../src/rust/api/session.dart';

/// Pulls from a native subscription as long as its listener can receive lines.
Stream<String> subscriptionLines(Future<Subscription> Function() open) {
  late final StreamController<String> output;
  late final Future<Subscription> opening;
  var stopped = false;
  var reading = false;

  Future<void> read() async {
    if (stopped || reading) return;
    reading = true;
    try {
      final subscription = await opening;
      while (!stopped && !output.isPaused) {
        final line = await subscription.next();
        if (!stopped) output.add(line);
      }
    } catch (error, stack) {
      if (!stopped) {
        output.addError(error, stack);
        unawaited(output.close());
      }
    } finally {
      reading = false;
    }
  }

  Future<void> stop() async {
    stopped = true;
    final subscription = await opening.then<Subscription?>(
      (subscription) => subscription,
      onError: (Object _, StackTrace _) => null,
    );
    if (subscription == null) return;
    try {
      await subscription.close();
    } finally {
      subscription.dispose();
    }
  }

  output = StreamController<String>(
    sync: true,
    onListen: () {
      opening = Future.sync(open);
      unawaited(read());
    },
    onResume: () => unawaited(read()),
    onCancel: stop,
  );
  return output.stream;
}
