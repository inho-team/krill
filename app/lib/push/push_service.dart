import 'dart:convert';
import 'dart:io';

import '../model/protocol.dart';
import 'gateway_client.dart';

String? notificationText(String kind, String language) =>
    switch ((kind, language == 'ko')) {
      ('blocked', true) => '응답이 필요해요',
      ('done', true) => '끝났어요',
      ('test', true) => '알림 시험이에요',
      ('inbox', true) => '검토할 항목이 있어요',
      ('decision', true) => '결정이 필요해요',
      ('blocked', false) => 'Needs you',
      ('done', false) => 'Done',
      ('test', false) => 'This is a test notification',
      ('inbox', false) => 'Something to review',
      ('decision', false) => 'Decision needed',
      _ => null,
    };

class PushTap {
  const PushTap(this.daemon, this.term);

  final String daemon;
  final String term;

  static PushTap? fromPayload(String? payload) {
    if (payload == null) return null;
    try {
      final json = jsonDecode(payload);
      if (json case {
        'daemon': final String daemon,
        'term': final String term,
      }) {
        return PushTap(daemon, term);
      }
    } on FormatException {
      return null;
    }
    return null;
  }
}

sealed class TapTarget {
  const TapTarget(this.machine);

  final String machine;
}

final class SessionTarget extends TapTarget {
  const SessionTarget(super.machine, this.term);

  final int term;
}

final class InboxTarget extends TapTarget {
  const InboxTarget(super.machine, {this.item, this.decision});

  final int? item;
  final int? decision;
}

class PushService {
  PushService({required this._gateway, required this._getToken, this.file});

  final GatewayClient _gateway;
  final Future<String?> Function()? _getToken;
  final File? file;
  final _active = <String, SessionRpc>{};
  final _registered = <String, _Registration>{};
  Future<void> _pending = Future.value();
  Future<void>? _loaded;
  String? _token;

  bool get enabled => _getToken != null;

  Future<void> connected(String id, SessionRpc rpc) {
    if (!enabled) return Future.value();
    _active[id] = rpc;
    return _serialize(() async {
      if (!identical(_active[id], rpc)) return;
      await _register(id, rpc);
      await _clearRetired();
    });
  }

  void disconnected(String id) => _active.remove(id);

  Future<void> tokenChanged(String token) {
    if (!enabled || token.isEmpty) return Future.value();
    _token = token;
    return _serialize(() async {
      if (_token != token) return;
      Object? issue;
      for (final entry in _active.entries.toList()) {
        if (!identical(_active[entry.key], entry.value)) continue;
        try {
          await _register(entry.key, entry.value);
        } catch (error) {
          issue ??= error;
        }
      }
      if (issue != null) throw issue;
    });
  }

  Future<void> removeMachine(String id, {SessionRpc? rpc}) {
    if (!enabled) return Future.value();
    final connection = rpc ?? _active[id];
    _active.remove(id);
    return _serialize(() async {
      final record = _registered[id];
      if (connection != null) {
        try {
          await connection((session) => session.pushUnregister());
        } catch (_) {
          // Revoking the gateway handle also stops delivery for an offline daemon.
        }
      }
      if (record == null) return;
      _registered[id] = record.retire();
      await _save();
      await _clearRetired();
    });
  }

  Future<void> _clearRetired() async {
    var removed = false;
    for (final entry in _registered.entries.toList()) {
      final record = entry.value;
      if (!record.retired) continue;
      try {
        await _deleteIfUnused(record, except: entry.key);
        _registered.remove(entry.key);
        removed = true;
      } catch (_) {
        // Retry disconnected cleanup the next time the app connects.
      }
    }
    if (removed) await _save();
  }

  Future<TapTarget?> tapTarget(PushTap tap) async {
    if (!enabled || !RegExp(r'^[A-Za-z0-9_-]{22}$').hasMatch(tap.daemon)) {
      return null;
    }
    final match = RegExp(r'^([id]?)([0-9]+)$').firstMatch(tap.term);
    if (match == null) return null;
    final prefix = match[1];
    final id = int.tryParse(match[2]!);
    if (id == null || id < 1 || (prefix == '' && id > 0xffffffff)) return null;
    await (_loaded ??= _load());
    for (final entry in _registered.entries) {
      if (!entry.value.retired && entry.value.key.startsWith(tap.daemon)) {
        return switch (prefix) {
          'i' => InboxTarget(entry.key, item: id),
          'd' => InboxTarget(entry.key, decision: id),
          _ => SessionTarget(entry.key, id),
        };
      }
    }
    return null;
  }

  Future<void> _register(String id, SessionRpc rpc) async {
    final info = await rpc((session) => session.pushInfo());
    final url = info.gateway;
    final key = info.signingKey;
    if (url == null ||
        key == null ||
        !RegExp(r'^[A-Za-z0-9_-]{43}$').hasMatch(key)) {
      return;
    }
    final gateway = Uri.parse(url);
    final token = _token ?? await _getToken?.call();
    if (token == null || token.isEmpty) return;
    _token ??= token;
    final effective = _token!;
    final old = _registered[id];
    if (old?.matches(gateway, key, effective) ?? false) return;
    final shared = _registered.values
        .where((record) => record.matches(gateway, key, effective))
        .firstOrNull;
    final handle =
        shared?.handle ?? await _gateway.register(gateway, effective, key);
    await rpc((session) => session.pushRegister(handle: handle));
    _registered[id] = _Registration(gateway, key, effective, handle);
    await _save();
    if (old != null && old.handle != handle) {
      try {
        await _deleteIfUnused(old);
      } catch (_) {
        // The daemon already uses the new handle. A stale FCM token expires separately.
      }
    }
  }

  Future<void> _deleteIfUnused(_Registration record, {String? except}) async {
    if (_registered.entries.any(
      (entry) =>
          entry.key != except &&
          entry.value.gateway == record.gateway &&
          entry.value.handle == record.handle,
    )) {
      return;
    }
    await _gateway.delete(record.gateway, record.handle);
  }

  Future<void> _serialize(Future<void> Function() task) {
    final work = _pending.then((_) async {
      await (_loaded ??= _load());
      await task();
    });
    _pending = work.catchError((Object _) {});
    return work;
  }

  Future<void> _load() async {
    final source = file;
    if (source == null || !await source.exists()) return;
    final raw = await source.readAsString();
    try {
      final json = jsonDecode(raw);
      if (json is! JsonObject) return;
      for (final entry in json.entries) {
        if (entry.value case {
          'gateway': final String gateway,
          'key': final String key,
          'token': final String token,
          'handle': final String handle,
        }) {
          _registered[entry.key] = _Registration(
            Uri.parse(gateway),
            key,
            token,
            handle,
            retired: (entry.value as JsonObject)['retired'] == true,
          );
        }
      }
    } on FormatException {
      _registered.clear();
    }
  }

  Future<void> _save() async {
    final source = file;
    if (source == null) return;
    await source.parent.create(recursive: true);
    final pending = File('${source.path}.tmp');
    await pending.writeAsString(
      jsonEncode({
        for (final entry in _registered.entries)
          entry.key: entry.value.toJson(),
      }),
      flush: true,
    );
    await pending.rename(source.path);
  }
}

class _Registration {
  const _Registration(
    this.gateway,
    this.key,
    this.token,
    this.handle, {
    this.retired = false,
  });

  final Uri gateway;
  final String key;
  final String token;
  final String handle;
  final bool retired;

  _Registration retire() =>
      _Registration(gateway, key, token, handle, retired: true);

  bool matches(Uri gateway, String key, String token) =>
      !retired &&
      this.gateway == gateway &&
      this.key == key &&
      this.token == token;

  JsonObject toJson() => {
    'gateway': gateway.toString(),
    'key': key,
    'token': token,
    'handle': handle,
    if (retired) 'retired': true,
  };
}
