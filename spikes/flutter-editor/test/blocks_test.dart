// ignore_for_file: deprecated_member_use
import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_editor_spike/src/blocks.dart';
import 'package:krill_editor_spike/src/decorations.dart';
import 'package:re_editor/re_editor.dart';

String plain(InlineSpan span) => span.toPlainText(includeSemanticsLabels: false);

// re_editor caches the platform in a lazy global, so every widget test runs
// as macOS from the first build on.
final macOS = TargetPlatformVariant.only(TargetPlatform.macOS);

void main() {
  test('range styles split syntax spans at arbitrary offsets', () {
    const span = TextSpan(style: TextStyle(fontSize: 13), children: [
      TextSpan(text: 'let ', style: TextStyle(color: Color(0xffc678dd))),
      TextSpan(text: 'value_name', style: TextStyle(color: Color(0xffe06c75))),
      TextSpan(text: ' = 1;'),
    ]);
    final out = applyRangeStyles(span, const [
      RangeStyle(6, 9, TextStyle(decoration: TextDecoration.underline,
          decorationStyle: TextDecorationStyle.wavy)),
    ]);
    expect(plain(out), 'let value_name = 1;');
    final parts = out.children!.cast<TextSpan>();
    final wavy = parts.where((s) => s.style?.decorationStyle == TextDecorationStyle.wavy);
    expect(wavy.map((s) => s.text).join(), 'lue');
    // The syntax colour of the token survives under the underline.
    expect(wavy.single.style!.color, const Color(0xffe06c75));
    expect(wavy.single.style!.fontSize, 13);
  });

  Widget harness(CodeLineEditingController c, GutterModel g, ParagraphTap t,
          {ValueChanged<HoverInfo?>? onHover}) =>
      MaterialApp(
        home: Scaffold(
          body: HoverLayer(
            tap: t,
            controller: c,
            onHover: onHover,
            child: CodeEditor(
              controller: c,
              wordWrap: false,
              indicatorBuilder: gutterBuilder(gutter: g, tap: t),
            ),
          ),
        ),
      );

  testWidgets('gutter marker column toggles a breakpoint on the tapped line', (tester) async {
    final c = CodeLineEditingController.fromText(
        List.generate(50, (i) => 'fn item_$i() {}').join('\n'));
    final g = GutterModel();
    final t = ParagraphTap();
    await tester.pumpWidget(harness(c, g, t));
    await tester.pumpAndSettle();
    final p = t.paragraphs[4];
    await tester.tapAt(Offset(kNumberWidth + 6, p.top + p.height / 2));
    await tester.pumpAndSettle(const Duration(milliseconds: 400));
    expect(g.breakpoints, {p.index});
  }, variant: macOS);

  testWidgets('hover maps a pointer to the character and word under it', (tester) async {
    final c = CodeLineEditingController.fromText(
        List.generate(50, (i) => 'fn item_$i() {}').join('\n'));
    final t = ParagraphTap();
    HoverInfo? info;
    await tester.pumpWidget(harness(c, GutterModel(), t, onHover: (i) => info = i));
    await tester.pumpAndSettle();
    final rect = t.rectsFor(7, 4, 5).single; // the 't' of item_7
    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await mouse.addPointer(location: Offset.zero);
    await mouse.moveTo(rect.center + const Offset(kGutterWidth, 0));
    await tester.pumpAndSettle();
    expect(info, isNotNull);
    expect(info!.position.index, 7);
    expect(info!.position.offset, anyOf(4, 5));
    expect(info!.word, 'item_7');
    await mouse.removePointer();
  }, variant: macOS);
}
