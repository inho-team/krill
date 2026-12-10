import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support.dart';

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() {
    String? text;
    final messenger = binding.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(SystemChannels.platform, (call) async {
      if (call.method == 'Clipboard.getData') return {'text': text};
      if (call.method == 'Clipboard.setData')
        text = (call.arguments as Map)['text'] as String;
      return null;
    });
    addTearDown(
      () => messenger.setMockMethodCallHandler(SystemChannels.platform, null),
    );
  });

  testWidgets('copy_joins_in_document_order', (t) async {
    final c = mc('«ab»c\nline|\nd⟪ef⟫');
    await c.copy();
    expect(
      (await Clipboard.getData(Clipboard.kTextPlain))!.text,
      'ab\nline\nef',
    );
  }, variant: macOS);

  testWidgets('paste_per_cursor_when_counts_match', (t) async {
    final c = mc('|\n|\n¦');
    await Clipboard.setData(const ClipboardData(text: '1\n2\n3'));
    c.paste();
    await t.pump();
    expect(marked(c), '1|\n2|\n3¦');
  }, variant: macOS);

  testWidgets('paste_whole_text_when_counts_differ', (t) async {
    final c = mc('|\n¦');
    await Clipboard.setData(const ClipboardData(text: '1\n2\n3'));
    c.paste();
    await t.pump();
    expect(c.text, '1\n2\n3\n1\n2\n3');
  }, variant: macOS);

  testWidgets('paste_crlf_with_trailing_break_per_cursor', (t) async {
    final c = mc('x|\ny|\nz¦');
    await Clipboard.setData(const ClipboardData(text: 'a\r\nb\r\nc\r\n'));
    c.paste();
    await t.pump();
    expect(c.text, 'xa\nyb\nzc');
    expect(c.lastEditBatch!.edits, hasLength(3));
  }, variant: macOS);

  testWidgets('cut_mixed_carets_and_ranges_one_undo', (t) async {
    const original = 'a«bc»\nline|\nz¦z';
    final c = mc(original);
    c.cut();
    await t.pump();
    expect(c.text, 'a');
    expect(
      (await Clipboard.getData(Clipboard.kTextPlain))!.text,
      'bc\nline\nzz',
    );
    c.undo();
    expect(marked(c), original);
    expect(c.canUndo, isFalse);
  }, variant: macOS);

  testWidgets('cut_unions_overlapping_line_and_character_ranges', (t) async {
    final c = mc('a|bc«def\ng»h\ni¦j');
    c.cut();
    await t.pump();
    expect(c.text, 'h');
  }, variant: macOS);
}
