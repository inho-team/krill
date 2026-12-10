import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/mobile/diagnostics_feed.dart';
import 'package:krill_app/editor/mobile/mobile_doc.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/model/protocol.dart';

import 'diff_screen_test.dart' show absolute, diffDaemon;

void main() {
  test('feeds_diagnostics_events_verbatim', () async {
    final daemon = diffDaemon();
    addTearDown(daemon.dispose);
    final received = <JsonObject>[];
    final feed = MobileDiagnosticsFeed(
      rawEvents: daemon.rawEvents,
      onLspEvent: received.add,
    );
    addTearDown(feed.dispose);
    final event = {
      'method': 'textDocument/publishDiagnostics',
      'params': {'uri': 'file://$absolute'},
    };
    daemon.emitLsp(event);
    await Future<void>.delayed(Duration.zero);
    expect(received, [
      {'type': 'lsp', ...event},
    ]);
  });

  test('ignores_other_methods_and_server_requests', () async {
    final daemon = diffDaemon();
    addTearDown(daemon.dispose);
    final received = <JsonObject>[];
    final feed = MobileDiagnosticsFeed(
      rawEvents: daemon.rawEvents,
      onLspEvent: received.add,
    );
    addTearDown(feed.dispose);
    daemon.emitLsp({'method': 'window/logMessage'});
    daemon.emitLsp({
      'method': 'textDocument/publishDiagnostics',
      'token': 'server',
    });
    await Future<void>.delayed(Duration.zero);
    expect(received, isEmpty);
  });

  test('shift_applied_once_per_change', () async {
    final daemon = diffDaemon();
    addTearDown(daemon.dispose);
    final shifted = <(String, List<Change>)>[];
    final doc = await MobileDoc.open(
      daemon,
      absolute,
      syntax: (_, _) async => null,
      shift: (path, changes) => shifted.add((path, changes)),
    );
    addTearDown(doc.close);
    daemon.emitDoc({
      'kind': 'changed',
      'path': absolute,
      'version': 2,
      'dirty': true,
      'changes': [
        {'text': 'new'},
      ],
    });
    await Future<void>.delayed(Duration.zero);
    expect(shifted.single.$1, absolute);
    expect(shifted.single.$2.single.text, 'new');
    expect(doc.doc.version, 2);
  });
}
