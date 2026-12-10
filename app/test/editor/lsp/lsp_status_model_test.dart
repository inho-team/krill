import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';

import '../fakes.dart';

void main() {
  late int requests;
  late String? state;
  LspStatusModel create(WidgetTester tester) {
    requests = 0;
    state = null;
    final caps = CapabilityRegistry();
    final status = LspStatusModel(
      client: LspClient(
        newKey: nextEditKey,
        call: (_, _) async {
          requests++;
          return {
            'servers': [
              if (state != null)
                {
                  'lang': 'rust',
                  'root': '/w',
                  'server': 'rust-analyzer',
                  'state': state,
                  'last_used': 0,
                  'footprint_bytes': 0,
                  if (state == 'running')
                    'capabilities': {'hoverProvider': true},
                },
            ],
          };
        },
      ),
      caps: caps,
      bridge: FakeIntelBridge(),
      clock: tester.binding.clock.now,
    );
    addTearDown(caps.dispose);
    addTearDown(status.dispose);
    return status;
  }

  testWidgets('status_refresh_coalesced_within_1s', (tester) async {
    final status = create(tester)
      ..setVisible(true)
      ..refresh()
      ..refresh();
    await tester.pump();
    expect(requests, 1);
    await tester.pump(const Duration(milliseconds: 999));
    expect(requests, 1);
    await tester.pump(const Duration(milliseconds: 1));
    expect(requests, 2);
    status.setVisible(false);
  });

  testWidgets('status_polls_every_2s_while_starting_then_stops', (
    tester,
  ) async {
    final status = create(tester);
    state = 'starting';
    status.setVisibleLanguages({'rust'});
    status.setVisible(true);
    await tester.pump();
    expect(requests, 1);
    state = 'running';
    await tester.pump(const Duration(seconds: 2));
    expect(requests, 2);
    await tester.pump(const Duration(seconds: 4));
    expect(requests, 2);
    status.setVisible(false);
  });

  testWidgets('status_refreshes_after_unavailable_and_first_success', (
    tester,
  ) async {
    final status = create(tester)..setVisible(true);
    await tester.pump();
    status.reportFailure('rust', const LspUnavailable(null));
    await tester.pump(const Duration(seconds: 1));
    expect(requests, 2);
    status.reportSuccess('rust');
    await tester.pump(const Duration(seconds: 1));
    expect(requests, 3);
    status.setVisible(false);
  });

  testWidgets('status_timers_stop_when_not_visible', (tester) async {
    final status = create(tester);
    state = 'starting';
    status.setVisibleLanguages({'rust'});
    status.setVisible(true);
    await tester.pump();
    status.refresh();
    status.setVisible(false);
    await tester.pump(const Duration(seconds: 32));
    expect(requests, 1);
    expect(status.servers, isEmpty);
  });
}
