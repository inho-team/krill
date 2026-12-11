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
  for (final truncated in [false, true]) {
    testWidgets(
      truncated ? 'truncated cannot replace all' : 'stopped cannot replace all',
      (tester) async {
        final events = StreamController<JsonObject>.broadcast();
        addTearDown(() => unawaited(events.close()));
        final bridge = FakeIntelBridge();
        final applied = <JsonObject>[];
        var confirm = false;
        Future<JsonObject> call(String method, JsonObject params) async {
          if (method == 'edit.apply') {
            applied.add(params);
            return {'applied': true};
          }
          if (method == 'fs.read') return {'text': 'abc abc', 'hash': 'base'};
          return {'id': 13};
        }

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
                applier: EditApplier(
                  call: call,
                  bridge: bridge,
                  newKey: nextEditKey,
                  openDoc: (_) => null,
                  preview: (_) async => confirm ? {0} : null,
                ),
                openDoc: (_) => null,
                onOpen: (_, _) {},
              ),
            ),
          ),
        );
        await tester.pump(const Duration(milliseconds: 300));
        events.add({
          'type': 'search_hits',
          'id': 13,
          'done': truncated,
          'truncated': truncated,
          'hits': [
            {
              'path': '/p/test',
              'line': 0,
              'character': 0,
              'end_character': 3,
              'preview': 'abc',
            },
          ],
        });
        await tester.pump();
        if (!truncated) {
          await tester.tap(find.text('Stop'));
          await tester.pump();
        }
        await tester.tap(find.text('Replace'));
        await tester.pump();
        expect(find.text('Replace all'), findsNothing);
        expect(find.text('Replace shown matches'), findsOneWidget);
        expect(find.textContaining('Partial search'), findsOneWidget);

        final replace = find.text('Replace shown matches');
        await tester.tap(replace);
        await tester.pumpAndSettle();
        expect(applied, isEmpty);

        confirm = true;
        await tester.tap(replace);
        await tester.pumpAndSettle();
        final step = (applied.single['steps'] as List).single as JsonObject;
        expect(step['changes'], [
          {
            'range': {
              'start': {'line': 0, 'character': 0},
              'end': {'line': 0, 'character': 3},
            },
            'text': '',
          },
        ]);
        await tester.pumpWidget(const SizedBox());
      },
    );
  }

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
