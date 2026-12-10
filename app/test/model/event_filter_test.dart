import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/model/event_filter.dart';
import 'package:krill_app/model/protocol.dart';

import '../support/fake_rpc.dart';

void main() {
  test('filters_events_by_type', () async {
    final rpc = FakeRpc();
    const inbox = <String, dynamic>{'type': 'inbox', 'id': 42};
    const git = <String, dynamic>{'type': 'git', 'path': 'repo'};
    final filtered = eventsOf(rpc.events.stream, {'inbox', 'git'}).toList();

    for (final event in <JsonObject>[
      {'type': 'snapshot'},
      inbox,
      {'type': 1},
      {},
      git,
    ]) {
      rpc.events.add(event);
    }
    await rpc.events.close();

    expect(await filtered, [same(inbox), same(git)]);
  });
}
