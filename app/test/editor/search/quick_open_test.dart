import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/quick_open.dart';
import 'package:krill_app/editor/search/path_fuzzy.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  test('basename_match_ranks_above_path_match', () {
    expect(
      scorePath('tool', 'src/tool.rs'),
      greaterThan(scorePath('tool', 'tool/module.rs')!),
    );
  });

  test('segment_start_bonus', () {
    expect(
      scorePath('ecd', 'editor/core/doc.rs'),
      greaterThan(scorePath('ecd', 'bedcode.rs')!),
    );
  });

  test('path_with_line_and_column_parsed', () {
    expect(parseQuickOpenInput('foo.rs:42:7'), (
      query: 'foo.rs',
      line: 42,
      column: 7,
    ));
    expect(parseQuickOpenInput('foo.rs:42'), (
      query: 'foo.rs',
      line: 42,
      column: null,
    ));
  });

  test(
    'cache_reused_within_30s_and_refreshed_after_and_recent_first',
    () async {
      var now = DateTime(2026);
      var calls = 0;
      final model = QuickOpenModel((_, _) async {
        calls++;
        return {
          'paths': ['a.rs', 'b.rs'],
          'truncated': false,
        };
      }, clock: () => now);
      model.remember('/p/b.rs');
      await model.open('/p');
      expect(model.results, ['b.rs', 'a.rs']);
      now = now.add(const Duration(seconds: 29));
      await model.open('/p');
      expect(calls, 1);
      now = now.add(const Duration(seconds: 1));
      await model.open('/p');
      expect(calls, 2);
      model.update('b.rs:42:7');
      expect(model.choice('b.rs'), (path: '/p/b.rs', line: 41, column: 6));
      model.dispose();
    },
  );

  testWidgets('truncated_hint_shown', (tester) async {
    final model = QuickOpenModel(
      (_, _) async => {
        'paths': ['a.rs'],
        'truncated': true,
      },
    );
    await model.open('/p');
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(body: QuickOpen(model: model)),
      ),
    );
    expect(find.text('Only some files are shown'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    model.dispose();
  });
}
