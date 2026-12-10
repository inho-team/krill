import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/intel/markup_view.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  test('parse_markdown_fenced_code_and_inline', () {
    final blocks = parseMarkdown('**Bold** `code`\n\n```rust\nlet x = 1;\n```');
    expect(blocks, hasLength(2));
    expect(
      inlineMarkup((blocks.first as Paragraph).text).map((span) => span.text),
      ['Bold', ' ', 'code'],
    );
    expect((blocks.last as CodeBlock).lang, 'rust');
    expect((blocks.last as CodeBlock).code, 'let x = 1;');
  });

  testWidgets('text_fence_rendered_as_plain_code', (tester) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: MarkupView(blocks: [CodeBlock('text', '**code**')]),
        ),
      ),
    );
    expect(find.text('**code**'), findsOneWidget);
  });
}
