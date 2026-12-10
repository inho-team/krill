import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/completion_controller.dart';
import 'package:krill_app/editor/desktop/intel/completion_overlay.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/protocol.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  testWidgets('overlay_shows_10_rows_and_stays_inside_bounds', (tester) async {
    final items = List.generate(
      20,
      (index) => fx.CompletionItem(
        label: 'choice $index',
        sortText: '$index',
        filterText: 'choice $index',
        insertText: 'choice$index',
        additionalEdits: const [],
        rawJson: '{}',
        isSnippet: false,
        preselect: false,
        documentation: 'Details',
      ),
    );
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: Align(
            alignment: Alignment.topLeft,
            child: SizedBox(
              width: 800,
              height: 300,
              child: CompletionOverlay(
                state: CompletionState(
                  items,
                  0,
                  const DocRange(Pos(0, 0), Pos(0, 0)),
                  '',
                ),
                onChoose: (_) {},
              ),
            ),
          ),
        ),
      ),
    );
    expect(tester.getSize(find.byType(ListView)).height, 240);
    expect(find.text('Details'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
