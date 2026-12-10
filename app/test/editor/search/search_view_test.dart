import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/search_view.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/intel/edit_applier.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:material_ui/material_ui.dart';

import '../fakes.dart';

void main() {
  for (final done in [false, true]) {
    testWidgets(
      done
          ? 'truncated_shows_cap_message'
          : 'closing_panel_cancels_running_search',
      (tester) async {
        final events = StreamController<JsonObject>.broadcast();
        final cancelled = <int>[];
        final bridge = FakeIntelBridge();
        Future<JsonObject> call(String method, JsonObject params) async {
          if (method == 'search.cancel') cancelled.add(params['id'] as int);
          return {'id': 13};
        }

        final applier = EditApplier(
          call: call,
          bridge: bridge,
          newKey: nextEditKey,
          openDoc: (_) => null,
          preview: (_) async => null,
        );
        await tester.pumpWidget(
          MaterialApp(
            localizationsDelegates: appLocalizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: Scaffold(
              body: SearchView(
                root: '/p',
                call: call,
                events: events.stream,
                bridge: bridge,
                initialQuery: 'abc',
                applier: applier,
                openDoc: (_) => null,
                onOpen: (_, _) {},
              ),
            ),
          ),
        );
        await tester.pump(const Duration(milliseconds: 300));
        if (done) {
          events.add({
            'type': 'search_hits',
            'id': 13,
            'done': true,
            'truncated': true,
            'hits': [],
          });
          await tester.pump();
          expect(find.text('Showing the first 10,000 results'), findsOneWidget);
        }
        await tester.pumpWidget(const SizedBox());
        await tester.pump();
        expect(cancelled, done ? isEmpty : [13]);
        unawaited(events.close());
      },
    );
  }
}
