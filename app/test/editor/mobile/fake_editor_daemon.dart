import 'dart:async';
import 'dart:convert';

import 'package:krill_app/editor/rpc.dart';
import 'package:krill_app/model/machine_state.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/session.dart' show Session;
import 'package:krill_app/src/rust/api/watch/event.dart';

import '../../support/doc_session.dart';
import '../../support/fake_session.dart';
import '../../support/watch_events.dart';

class FakeEditorDaemon extends MachineState implements EditorRpc {
  FakeEditorDaemon({this.termsById = const {}})
    : super(watch: () => throw StateError('fixture')) {
    // Typed calls reach the same JSON replies, so a test keeps one script.
    typed
      ..reply<void>(#sendBytes, (call) async {
        await this.call('send', {
          'id': call.namedArguments[#id],
          'bytes_b64': base64Encode(call.namedArguments[#bytes] as List<int>),
        });
        return null;
      })
      ..reply<void>(#termSizeReclaim, (call) async {
        await this.call('term.size.reclaim', {'id': call.namedArguments[#id]});
        return null;
      });
  }

  /// Typed session: documents bridge to [replies]; git reads are scripted.
  late final FakeSession typed = docSession(call);

  /// Named arguments of every typed call to [member], oldest first.
  List<Map<Symbol, dynamic>> typedCalls(Symbol member) => [
    for (final call in typed.calls)
      if (call.memberName == member) call.namedArguments,
  ];

  final Map<int, TermInfo> termsById;
  final calls = <(String, JsonObject)>[];
  final replies = <String, FutureOr<JsonObject> Function(JsonObject)>{};
  final _events = StreamController<JsonObject>.broadcast();
  final _typed = StreamController<WatchEvent>.broadcast();
  final _reconnected = StreamController<void>.broadcast();

  @override
  Map<int, TermInfo> get terms => termsById;
  @override
  ConnectionPhase get phase => ConnectionPhase.live;
  @override
  Stream<JsonObject> get rawEvents => _events.stream;
  @override
  Stream<WatchEvent> get events => _typed.stream;
  @override
  Stream<void> get reconnected => _reconnected.stream;

  @override
  Future<void> start() async {}

  @override
  Future<JsonObject> call(String method, [JsonObject params = const {}]) async {
    calls.add((method, params));
    return await replies[method]?.call(params) ?? {};
  }

  @override
  Future<T> rpc<T>(Future<T> Function(Session session) body) => body(typed);

  void emitDoc(JsonObject event) {
    _events.add({'type': 'doc', ...event});
    _typed.add(docEvent(event));
  }

  void emitLsp(JsonObject event) {
    _events.add({'type': 'lsp', ...event});
    _typed.add(lspEvent(event));
  }

  void emitReconnected() => _reconnected.add(null);

  @override
  void dispose() {
    unawaited(_events.close());
    unawaited(_typed.close());
    unawaited(_reconnected.close());
    super.dispose();
  }
}
