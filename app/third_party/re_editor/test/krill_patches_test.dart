import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

Future<void> _pumpEditor(
  WidgetTester tester,
  Widget child, {
  ThemeData? theme,
}) async {
  debugDefaultTargetPlatformOverride = TargetPlatform.macOS;
  await tester.pumpWidget(
    MaterialApp(
      theme: theme,
      home: Align(
        alignment: Alignment.topLeft,
        child: SizedBox(width: 400, height: 220, child: child),
      ),
    ),
  );
  await tester.pump();
}

Finder _field() => find.byWidgetPredicate(
  (widget) => widget.runtimeType.toString() == '_CodeField',
);

void main() {
  testWidgets('p1_no_isolate_dependency', (tester) async {
    final pubspec = File('pubspec.yaml').readAsStringSync();
    expect(pubspec, isNot(contains('re_highlight:')));
    expect(pubspec, isNot(contains('isolate_manager:')));
    await _pumpEditor(
      tester,
      CodeEditor(
        controller: CodeLineEditingController.fromText('plain text'),
        autofocus: false,
      ),
    );
    expect(_field(), findsOneWidget);
    expect(tester.takeException(), isNull);
  }, variant: const TargetPlatformVariant({TargetPlatform.macOS}));

  testWidgets('p2_editor_sees_material_ui_theme', (tester) async {
    const selection = Color(0xfff712ab);
    final controller = CodeLineEditingController.fromText('plain text');
    controller.selection = const CodeLineSelection(
      baseIndex: 0,
      baseOffset: 0,
      extentIndex: 0,
      extentOffset: 5,
    );
    await _pumpEditor(
      tester,
      CodeEditor(controller: controller),
      theme: ThemeData(
        textSelectionTheme: const TextSelectionThemeData(
          selectionColor: selection,
        ),
      ),
    );
    expect(_field(), paints..rect(color: selection));
  }, variant: const TargetPlatformVariant({TargetPlatform.macOS}));

  testWidgets('p3_line_number_respects_tight_width', (tester) async {
    await _pumpEditor(
      tester,
      CodeEditor(
        autofocus: false,
        indicatorBuilder: (context, controller, chunks, notifier) => SizedBox(
          width: 52,
          child: DefaultCodeLineNumber(
            controller: controller,
            notifier: notifier,
          ),
        ),
      ),
    );
    expect(tester.getSize(find.byType(DefaultCodeLineNumber)).width, 52);
    expect(tester.takeException(), isNull);
  }, variant: const TargetPlatformVariant({TargetPlatform.macOS}));

  testWidgets('p4_gutter_tap_wins_over_selection', (tester) async {
    var taps = 0;
    const gutter = ValueKey('gutter');
    final controller = CodeLineEditingController.fromText('first\nsecond');
    controller.selection = const CodeLineSelection.collapsed(
      index: 1,
      offset: 2,
    );
    final before = controller.selection;
    await _pumpEditor(
      tester,
      CodeEditor(
        controller: controller,
        indicatorBuilder: (context, editing, chunks, notifier) =>
            GestureDetector(
              key: gutter,
              behavior: HitTestBehavior.opaque,
              onTap: () => taps++,
              child: const SizedBox(width: 36, height: 40),
            ),
      ),
    );
    await tester.tapAt(
      tester.getTopLeft(find.byKey(gutter)) + const Offset(12, 8),
    );
    await tester.pump();
    expect(taps, 1);
    expect(controller.selection, before);
  }, variant: const TargetPlatformVariant({TargetPlatform.macOS}));

  testWidgets('p5_composing_has_underline', (tester) async {
    const underline = Color(0xffcc09e8);
    final controller = CodeLineEditingController.fromText('ㅎ');
    controller.selection = const CodeLineSelection.collapsed(
      index: 0,
      offset: 1,
    );
    controller.composing = const TextRange(start: 0, end: 1);
    await _pumpEditor(
      tester,
      CodeEditor(
        controller: controller,
        style: const CodeEditorStyle(composingUnderlineColor: underline),
      ),
    );
    expect(_field(), paints..line(color: underline, strokeWidth: 2));
  }, variant: const TargetPlatformVariant({TargetPlatform.macOS}));

  testWidgets('p13_idle_caret_stays_visible_and_resumes_on_input', (
    tester,
  ) async {
    const cursor = Color(0xfffa1705);
    const underline = Color(0xffcc09e8);
    final controller = CodeLineEditingController.fromText('한글');
    final focus = FocusNode();
    addTearDown(controller.dispose);
    addTearDown(focus.dispose);
    await _pumpEditor(
      tester,
      CodeEditor(
        controller: controller,
        focusNode: focus,
        style: const CodeEditorStyle(
          cursorColor: cursor,
          composingUnderlineColor: underline,
        ),
      ),
    );
    focus.requestFocus();
    await tester.pump();
    expect(_field(), paints..rrect(color: cursor));
    const halfPeriod = Duration(milliseconds: 500);
    await tester.pump(halfPeriod);
    expect(_field(), isNot(paints..rrect(color: cursor)));

    Future<void> expectIdleCaret() async {
      await tester.pump(const Duration(seconds: 4));
      expect(_field(), isNot(paints..rrect(color: cursor)));
      await tester.pump(halfPeriod);
      expect(_field(), paints..rrect(color: cursor));
      await tester.pump(halfPeriod);
      expect(_field(), paints..rrect(color: cursor));
    }

    Future<void> expectBlinkRestarted() async {
      await tester.pump(Duration.zero);
      expect(_field(), paints..rrect(color: cursor));
      await tester.pump(halfPeriod);
      expect(_field(), isNot(paints..rrect(color: cursor)));
    }

    await expectIdleCaret();
    await tester.sendKeyEvent(LogicalKeyboardKey.shiftLeft);
    await expectBlinkRestarted();

    await expectIdleCaret();
    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await mouse.addPointer(location: tester.getCenter(_field()));
    await mouse.moveBy(const Offset(10, 0));
    await expectBlinkRestarted();
    await mouse.removePointer();

    await expectIdleCaret();
    controller.selection = const CodeLineSelection.collapsed(
      index: 0,
      offset: 1,
    );
    await expectBlinkRestarted();

    await expectIdleCaret();
    controller.composing = const TextRange(start: 0, end: 1);
    await expectBlinkRestarted();
    await expectIdleCaret();
    expect(controller.isComposing, isTrue);
    expect(_field(), paints..line(color: underline, strokeWidth: 2));

    focus.unfocus();
    await tester.pump();
    expect(_field(), isNot(paints..rrect(color: cursor)));
    await tester.pumpWidget(const SizedBox());
  }, variant: const TargetPlatformVariant({TargetPlatform.macOS}));

  testWidgets('p13_pointer_motion_keeps_caret_blink_phase', (tester) async {
    const cursor = Color(0xfffa1705);
    final controller = CodeLineEditingController.fromText('text');
    final focus = FocusNode();
    addTearDown(controller.dispose);
    addTearDown(focus.dispose);
    await _pumpEditor(
      tester,
      CodeEditor(
        controller: controller,
        focusNode: focus,
        style: const CodeEditorStyle(cursorColor: cursor),
      ),
    );
    focus.requestFocus();
    final center = tester.getCenter(_field());
    final mouse = await tester.createGesture(kind: PointerDeviceKind.mouse);
    await mouse.addPointer(location: center);
    await tester.pump();

    const quarterSecond = Duration(milliseconds: 250);
    await tester.pump(quarterSecond);
    await mouse.moveBy(const Offset(3, 0));
    await tester.pump(quarterSecond);
    expect(_field(), isNot(paints..rrect(color: cursor)));
    await mouse.moveBy(const Offset(3, 0));
    await tester.pump(quarterSecond);
    expect(_field(), isNot(paints..rrect(color: cursor)));
    await mouse.removePointer();

    await tester.pump(const Duration(milliseconds: 4750));
    expect(_field(), isNot(paints..rrect(color: cursor)));
    await tester.pump(const Duration(milliseconds: 500));
    expect(_field(), paints..rrect(color: cursor));
    await tester.pumpWidget(const SizedBox());
  }, variant: const TargetPlatformVariant({TargetPlatform.macOS}));
}
