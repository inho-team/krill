import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/push/gateway_client.dart';
import 'package:krill_app/push/push_service.dart';
import 'package:krill_app/src/rust/api/push.dart';

import '../support/fake_session.dart';

const _keyA = 'abcdefghijklmnopqrstuv0123456789ABCDEFGHIJK';
const _keyB = '0123456789abcdefghijklABCDEFGHIJKLMNOPQRSTU';
const _gateway = 'https://push.example.test';

class _Harness {
  _Harness({bool enabled = true}) {
    service = PushService(
      gateway: GatewayClient(
        client: MockClient((request) async {
          requests.add(request);
          if (request.method == 'DELETE') return http.Response('', 204);
          return http.Response(
            jsonEncode({'handle': 'h${requests.length}'}),
            201,
          );
        }),
      ),
      getToken: enabled ? () async => 'token-1' : null,
    );
  }

  final requests = <http.Request>[];
  final calls = <(String, String, JsonObject)>[];
  late final PushService service;

  SessionRpc machine(String id, String key) {
    final session = FakeSession()
      ..reply<PushInfoView>(#pushInfo, (_) {
        calls.add((id, 'push.info', {}));
        return PushInfoView(gateway: _gateway, signingKey: key);
      })
      ..reply<void>(#pushRegister, (call) {
        calls.add((
          id,
          'push.register',
          {'handle': call.namedArguments[#handle]},
        ));
        return null;
      })
      ..reply<void>(#pushUnregister, (_) {
        calls.add((id, 'push.unregister', {}));
        return null;
      });
    return <T>(body) => body(session);
  }
}

void main() {
  test('gateway registration and deletion preserve the base path', () async {
    final requests = <http.Request>[];
    final client = GatewayClient(
      client: MockClient((request) async {
        requests.add(request);
        return request.method == 'POST'
            ? http.Response('{"handle":"h1"}', 201)
            : http.Response('', 204);
      }),
    );
    for (final base in ['/_krill/push', '/_krill/push/']) {
      final url = Uri.parse('$_gateway$base');
      final handle = await client.register(url, 'token', _keyA);
      await client.delete(url, handle);
    }
    expect(requests.map((request) => request.url.path), [
      '/_krill/push/v1/handles',
      '/_krill/push/v1/handles/h1',
      '/_krill/push/v1/handles',
      '/_krill/push/v1/handles/h1',
    ]);
  });

  test('registers_once_per_token_and_daemon', () async {
    final h = _Harness();
    final machine = h.machine('a', _keyA);
    await h.service.connected('a', machine);
    await h.service.connected('a', machine);
    expect(h.requests, hasLength(1));
    expect(h.requests.single.url.path, '/v1/handles');
    expect(jsonDecode(h.requests.single.body), {
      'platform': 'android',
      'token': 'token-1',
      'daemon_key': _keyA,
    });
    expect(h.calls.where((call) => call.$2 == 'push.register'), hasLength(1));
  });

  test('token_refresh_reregisters_all_machines', () async {
    final h = _Harness();
    await h.service.connected('a', h.machine('a', _keyA));
    await h.service.connected('b', h.machine('b', _keyB));
    await h.service.tokenChanged('token-2');
    final registrations = h.requests
        .where((request) => request.method == 'POST')
        .map((request) => jsonDecode(request.body));
    expect(
      registrations.where((body) => body['token'] == 'token-2'),
      hasLength(2),
    );
    expect(h.calls.where((call) => call.$2 == 'push.register'), hasLength(4));
  });

  test('remove_machine_unregisters', () async {
    final h = _Harness();
    await h.service.connected('a', h.machine('a', _keyA));
    await h.service.removeMachine('a');
    expect(h.calls.last.$2, 'push.unregister');
    expect(h.requests.last.method, 'DELETE');
    expect(h.requests.last.url.path, '/v1/handles/h1');
  });

  test('notification_text_by_kind_and_locale', () {
    expect(notificationText('blocked', 'ko'), '응답이 필요해요');
    expect(notificationText('done', 'ko'), '끝났어요');
    expect(notificationText('test', 'ko'), '알림 시험이에요');
    expect(notificationText('blocked', 'en'), 'Needs you');
    expect(notificationText('done', 'en'), 'Done');
    expect(notificationText('test', 'en'), 'This is a test notification');
    expect(notificationText('unknown', 'ko'), isNull);
  });

  test('notification_text_for_inbox_and_decision', () {
    expect(notificationText('inbox', 'ko'), '검토할 항목이 있어요');
    expect(notificationText('inbox', 'en'), 'Something to review');
    expect(notificationText('decision', 'ko'), '결정이 필요해요');
    expect(notificationText('decision', 'en'), 'Decision needed');
  });

  test('tap_opens_matching_session_or_list', () async {
    final h = _Harness();
    await h.service.connected('a', h.machine('a', _keyA));
    await h.service.connected('b', h.machine('b', _keyB));
    final prefix = _keyB.substring(0, 22);
    expect(
      await h.service.tapTarget(PushTap(prefix, '42')),
      isA<SessionTarget>()
          .having((target) => target.machine, 'machine', 'b')
          .having((target) => target.term, 'term', 42),
    );
    expect(await h.service.tapTarget(PushTap(prefix, 'test')), isNull);
    expect(
      await h.service.tapTarget(PushTap(_keyB.substring(0, 8), '42')),
      isNull,
    );
    expect(
      await h.service.tapTarget(const PushTap('abcdefghijklmnopqrstux', '42')),
      isNull,
    );
  });

  test('tap_term_kinds_route', () async {
    final h = _Harness();
    await h.service.connected('a', h.machine('a', _keyA));
    final prefix = _keyA.substring(0, 22);
    expect(
      await h.service.tapTarget(PushTap(prefix, '42')),
      isA<SessionTarget>(),
    );
    expect(
      await h.service.tapTarget(PushTap(prefix, 'i5')),
      isA<InboxTarget>()
          .having((target) => target.machine, 'machine', 'a')
          .having((target) => target.item, 'item', 5),
    );
    expect(
      await h.service.tapTarget(PushTap(prefix, 'd3')),
      isA<InboxTarget>()
          .having((target) => target.machine, 'machine', 'a')
          .having((target) => target.decision, 'decision', 3),
    );
    for (final term in ['d0', 'd-3', 'i0', 'i-1', 'i+5', 'i0x5', 'test']) {
      expect(await h.service.tapTarget(PushTap(prefix, term)), isNull);
    }
  });

  test('disabled_without_firebase_config', () async {
    final h = _Harness(enabled: false);
    expect(h.service.enabled, isFalse);
    await h.service.connected('a', h.machine('a', _keyA));
    await h.service.tokenChanged('token-2');
    await h.service.removeMachine('a');
    expect(h.calls, isEmpty);
    expect(h.requests, isEmpty);
  });
}
