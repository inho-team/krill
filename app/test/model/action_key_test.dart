import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/model/action_key.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/session.dart';

import '../support/fake_rpc.dart';
import '../support/fake_session.dart';

void main() {
  test('retry_reuses_request_id_new_tap_gets_new_id', () async {
    final rpc = FakeRpc();
    addTearDown(rpc.events.close);
    rpc.reply('wiki.apply', (_) {
      if (rpc.calls.length == 1) {
        throw const RpcFailure(-32004, 'unavailable');
      }
      return <String, dynamic>{'applied': true};
    });

    Future<JsonObject> tap({ActionKey? key}) => callOnceJson(
      rpc.call,
      'wiki.apply',
      (action) => {'key': action.wireKey()},
      key: key,
    );

    final firstKey = ActionKey();
    expect(await tap(key: firstKey), {'applied': true});
    await tap();

    expect(firstKey.requestId, matches(RegExp(r'^[0-9a-f]{32}$')));
    expect(rpc.calls, hasLength(3));
    final firstParams = {
      'key': {
        'caller': {'terminal': 0},
        'request_id': firstKey.requestId,
      },
    };
    expect(rpc.calls[0].$2, firstParams);
    expect(rpc.calls[1].$2, firstParams);
    expect(rpc.calls[2].$2, isNot(firstParams));
  });

  test('no_retry_on_other_errors', () async {
    final rpc = FakeRpc();
    addTearDown(rpc.events.close);
    const failure = RpcFailure(-32003, 'git_busy');
    rpc.reply('git.commit', (_) => failure);

    await expectLater(
      callOnceJson(
        rpc.call,
        'git.commit',
        (key) => {'request_id': key.requestId},
      ),
      throwsA(same(failure)),
    );
    expect(rpc.calls, hasLength(1));
  });

  test('call_once_retries_unavailable_with_same_key', () async {
    final keys = <String>[];
    var attempts = 0;
    Future<T> rpc<T>(Future<T> Function(Session) body) => body(FakeSession());

    final result = await callOnce<int>(rpc, (session, key) async {
      keys.add(key.requestId);
      if (++attempts == 1) throw const RpcFailure(-32004, 'unavailable');
      return 7;
    });

    expect(result, 7);
    expect(keys, hasLength(2));
    expect(keys[0], keys[1]);

    attempts = 0;
    final failure = const RpcFailure(-32004, 'unavailable');
    await expectLater(
      callOnce<int>(rpc, (session, key) async {
        attempts++;
        throw failure;
      }),
      throwsA(same(failure)),
    );
    expect(attempts, 2);

    final other = const RpcFailure(-32003, 'busy');
    attempts = 0;
    await expectLater(
      callOnce<int>(rpc, (session, key) async {
        attempts++;
        throw other;
      }),
      throwsA(same(other)),
    );
    expect(attempts, 1);
  });
}
