import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/problems_view.dart';
import 'package:krill_app/editor/diagnostics.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:material_ui/material_ui.dart';

import '../fakes.dart';

void main() {
  testWidgets('problems_sorted_by_severity_then_line_and_click_moves_caret', (
    tester,
  ) async {
    const path = '/p/a.rs';
    final backend = FakeDiagnosticsBackend()
      ..byPath[path] = [
        fakeDiagnostic(1, 0, 1, 4, severity: 'warning', message: 'warning'),
        fakeDiagnostic(5, 0, 5, 4, message: 'later error'),
        fakeDiagnostic(3, 1, 3, 4, message: 'first error'),
      ];
    final diagnostics = EditorDiagnostics(backend);
    Pos? moved;
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: ProblemsView(
            diagnostics: diagnostics,
            path: path,
            onNavigate: (pos) => moved = pos,
          ),
        ),
      ),
    );
    expect(
      tester.getTopLeft(find.text('first error')).dy,
      lessThan(tester.getTopLeft(find.text('later error')).dy),
    );
    expect(
      tester.getTopLeft(find.text('later error')).dy,
      lessThan(tester.getTopLeft(find.text('warning')).dy),
    );
    await tester.tap(find.text('first error'));
    expect((moved?.line, moved?.character), (3, 1));
    await tester.pumpWidget(const SizedBox());
    diagnostics.dispose();
  });

  testWidgets('problems_empty_state_text', (tester) async {
    final diagnostics = EditorDiagnostics(FakeDiagnosticsBackend());
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: ProblemsView(
            diagnostics: diagnostics,
            path: '/p/a.rs',
            onNavigate: (_) {},
          ),
        ),
      ),
    );
    expect(find.text('No problems in this file'), findsOneWidget);
    await tester.pumpWidget(const SizedBox());
    diagnostics.dispose();
  });
}
