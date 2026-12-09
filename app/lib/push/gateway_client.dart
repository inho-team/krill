import 'dart:convert';

import 'package:http/http.dart' as http;

class GatewayClient {
  const GatewayClient({required this._client});

  final http.Client _client;

  Uri _endpoint(Uri gateway, [String? handle]) {
    if (gateway.scheme != 'https' ||
        gateway.host.isEmpty ||
        gateway.userInfo.isNotEmpty) {
      throw const FormatException('Invalid push gateway');
    }
    final base = gateway.path.endsWith('/')
        ? gateway
        : gateway.replace(pathSegments: [...gateway.pathSegments, '']);
    return base.resolve(
      'v1/handles${handle == null ? '' : '/${Uri.encodeComponent(handle)}'}',
    );
  }

  Future<String> register(Uri gateway, String token, String daemonKey) async {
    final request = http.Request('POST', _endpoint(gateway))
      ..followRedirects = false
      ..headers['Content-Type'] = 'application/json'
      ..body = jsonEncode({
        'platform': 'android',
        'token': token,
        'daemon_key': daemonKey,
      });
    final response = await _send(request);
    if (response.statusCode != 201) {
      throw StateError('Push registration returned ${response.statusCode}');
    }
    final handle =
        (jsonDecode(response.body) as Map<String, dynamic>)['handle'];
    if (handle is! String || !RegExp(r'^[\w-]{1,64}$').hasMatch(handle)) {
      throw const FormatException('Invalid push handle');
    }
    return handle;
  }

  Future<void> delete(Uri gateway, String handle) async {
    final response = await _send(
      http.Request('DELETE', _endpoint(gateway, handle))
        ..followRedirects = false,
    );
    if (response.statusCode != 204 && response.statusCode != 404) {
      throw StateError('Push deletion returned ${response.statusCode}');
    }
  }

  Future<http.Response> _send(http.Request request) async {
    final response = await _client
        .send(request)
        .timeout(const Duration(seconds: 10));
    return http.Response.fromStream(response)
        .timeout(const Duration(seconds: 10));
  }
}
