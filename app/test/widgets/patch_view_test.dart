import 'package:flutter/widgets.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/widgets/patch_view.dart';

void main() {
  test('splits_multi_file_patch_with_hangul_paths', () {
    final files = splitPatch('''
diff --git a/docs/한글 파일.md b/docs/한글 파일.md
--- a/docs/한글 파일.md
+++ b/docs/한글 파일.md
@@ -1 +1 @@
-before
+after
diff --git a/src/a b.rs b/src/a b.rs
--- a/src/a b.rs
+++ /dev/null
@@ -1 +0,0 @@
-removed
@@ -5 +3,0 @@
-also removed
''');

    expect(files.map((file) => file.path), ['docs/한글 파일.md', 'src/a b.rs']);
    expect(files.map((file) => file.hunks.length), [1, 2]);
  });

  test('single_file_diff_without_header', () {
    final file = splitPatch('@@ -1 +1 @@\n-before\n+after\n').single;

    expect(file.path, isEmpty);
    expect(file.binary, isFalse);
    expect(file.hunks.single.lines.map((line) => line.text), [
      'before',
      'after',
    ]);
  });

  testWidgets('binary_file_marks_binary', (tester) async {
    const patch = r'''
diff --git "a/docs/\355\225\234\352\270\200 파일.png" "b/docs/\355\225\234\352\270\200 파일.png"
Binary files a/docs/한글 파일.png and b/docs/한글 파일.png differ
''';
    final file = splitPatch(patch).single;

    expect(file.path, 'docs/한글 파일.png');
    expect(file.binary, isTrue);
    expect(file.hunks, isEmpty);
    await tester.pumpWidget(const KrillApp(home: PatchView(patch: patch)));
    expect(find.text('docs/한글 파일.png'), findsOneWidget);
    expect(find.text('Binary file'), findsOneWidget);
  });

  testWidgets('builds_only_visible_lines', (tester) async {
    final patch = StringBuffer('@@ -0,0 +1,5000 @@\n');
    for (var i = 0; i < 5000; i++) {
      final suffix = i == 4999 ? ' ${'long' * 200}' : '';
      patch.writeln('+line $i$suffix');
    }
    await tester.pumpWidget(KrillApp(home: PatchView(patch: patch.toString())));

    expect(find.text('+line 0'), findsOneWidget);
    expect(find.textContaining('+line 4999'), findsNothing);
    final rows = find.byWidgetPredicate(
      (widget) =>
          widget is Text && (widget.data?.startsWith('+line ') ?? false),
      skipOffstage: false,
    );
    expect(rows.evaluate().length, inExclusiveRange(0, 200));
    final horizontal = find.byWidgetPredicate(
      (widget) =>
          widget is Scrollable && widget.axisDirection == AxisDirection.right,
    );
    expect(horizontal, findsOneWidget);
    expect(
      tester.state<ScrollableState>(horizontal).position.maxScrollExtent,
      greaterThan(0),
    );
  });

  testWidgets('shows_truncated_note', (tester) async {
    await tester.pumpWidget(
      const KrillApp(
        home: PatchView(
          patch: '@@ -1 +1 @@\n-before\n+after\n',
          truncated: true,
          wrap: true,
        ),
      ),
    );

    expect(find.text('@@ -1 +1 @@'), findsOneWidget);
    expect(find.text('−before'), findsOneWidget);
    expect(find.byType(SingleChildScrollView), findsNothing);
    expect(tester.widget<Text>(find.text('−before')).softWrap, isTrue);
    expect(find.text('Some entries are omitted'), findsOneWidget);
  });

  testWidgets('content_width_layouts_do_not_scale_with_lines', (tester) async {
    final patch = '@@ -0,0 +1,5000 @@\n${'+line\n' * 5000}';
    await tester.pumpWidget(KrillApp(home: PatchView(patch: patch)));

    var layouts = 0;
    final state = tester.state<PatchViewState>(find.byType(PatchView));
    state.measureContentWidth((text, style) {
      layouts++;
      return text.length.toDouble();
    });
    expect(layouts, inInclusiveRange(2, 3));
  });

  testWidgets('wide_hangul_line_is_not_clipped', (tester) async {
    final line = '+${'한글Ａ界' * 180}끝';
    await tester.pumpWidget(
      KrillApp(home: PatchView(patch: '@@ -0,0 +1 @@\n$line\n')),
    );

    final viewport = find.byType(SingleChildScrollView);
    final position = tester
        .state<ScrollableState>(
          find.byWidgetPredicate(
            (widget) =>
                widget is Scrollable &&
                widget.axisDirection == AxisDirection.right,
          ),
        )
        .position;
    final paragraph = tester.renderObject<RenderParagraph>(
      find.descendant(of: find.text(line), matching: find.byType(RichText)),
    );
    final lastGlyph = paragraph
        .getBoxesForSelection(
          TextSelection(baseOffset: line.length - 1, extentOffset: line.length),
        )
        .single
        .toRect();
    final viewportRect = tester.getRect(viewport);
    final end = paragraph.localToGlobal(lastGlyph.bottomRight).dx;
    expect(end, greaterThan(viewportRect.right));
    final offset = end - viewportRect.right + 1;
    expect(position.maxScrollExtent, greaterThanOrEqualTo(offset));
    position.jumpTo(offset);
    await tester.pump();
    expect(
      viewportRect.contains(paragraph.localToGlobal(lastGlyph.center)),
      isTrue,
    );
  });

  testWidgets('rebuild_with_same_patch_does_not_reparse', (tester) async {
    const firstPatch = '@@ -0,0 +1 @@\n+before\n';
    await tester.pumpWidget(const KrillApp(home: PatchView(patch: firstPatch)));
    final state = tester.state<PatchViewState>(find.byType(PatchView));
    final originalRows = state.debugRowCache;

    await tester.pumpWidget(
      const KrillApp(home: PatchView(patch: firstPatch, wrap: true)),
    );
    expect(state.debugRowCache, same(originalRows));
    await tester.pumpWidget(
      const KrillApp(
        home: PatchView(patch: firstPatch, wrap: true, truncated: true),
      ),
    );
    expect(state.debugRowCache, same(originalRows));
    expect(find.text('Some entries are omitted'), findsOneWidget);

    await tester.pumpWidget(
      const KrillApp(home: PatchView(patch: '@@ -0,0 +1 @@\n+after\n')),
    );
    expect(state.debugRowCache, isNot(same(originalRows)));
    expect(find.text('+after'), findsOneWidget);
    expect(find.text('+before'), findsNothing);
  });
}
