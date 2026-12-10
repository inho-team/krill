import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:mobile_editor_spike/main.dart';
import 'package:re_editor/re_editor.dart';

void main() {
  testWidgets('mobile editor opens a clipboard toolbar for a selected word', (
    tester,
  ) async {
    tester.binding.defaultBinaryMessenger.setMockMessageHandler(
      'flutter/assets',
      (message) async {
        if (message == null ||
            const StringCodec().decodeMessage(message) !=
                'assets/fixture_10k.rs') {
          return null;
        }
        return const StringCodec().encodeMessage('alpha beta\nsecond line');
      },
    );
    await tester.pumpWidget(const MaterialApp(home: SpikeEditor()));
    await tester.tap(find.text('열기'));
    await tester.pumpAndSettle();

    final editor = tester.state<CodeEditorState>(find.byType(CodeEditor));
    final point = editor.caretRect(
      const CodeLinePosition(index: 0, offset: 2),
    )!;
    await tester.longPressAt(point.center);
    await tester.pumpAndSettle();

    final toolbarFinder = find.byType(AdaptiveTextSelectionToolbar);
    expect(toolbarFinder, findsOneWidget);
    final toolbar = tester.widget<AdaptiveTextSelectionToolbar>(toolbarFinder);
    expect(
      toolbar.buttonItems!.map((item) => item.type),
      containsAll([
        ContextMenuButtonType.cut,
        ContextMenuButtonType.copy,
        ContextMenuButtonType.paste,
      ]),
    );
  });
}
