import 'package:flutter/services.dart' show LogicalKeyboardKey;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

const macOS = TargetPlatformVariant({TargetPlatform.macOS});

Future<void> sendChord(
  WidgetTester tester,
  List<LogicalKeyboardKey> modifiers,
  LogicalKeyboardKey key,
) async {
  for (final modifier in modifiers) {
    await tester.sendKeyDownEvent(modifier);
  }
  try {
    await tester.sendKeyEvent(key);
  } finally {
    for (final modifier in modifiers.reversed) {
      await tester.sendKeyUpEvent(modifier);
    }
  }
  await tester.pump();
}

Future<GlobalKey<CodeEditorState>> pumpEditor(
  WidgetTester tester,
  CodeLineEditingController controller, {
  Size size = const Size(600, 400),
}) async {
  final key = GlobalKey<CodeEditorState>();
  await tester.pumpWidget(
    MaterialApp(
      home: Align(
        alignment: Alignment.topLeft,
        child: SizedBox.fromSize(
          size: size,
          child: CodeEditor(
            key: key,
            controller: controller,
            autofocus: true,
            wordWrap: false,
          ),
        ),
      ),
    ),
  );
  await tester.pump();
  return key;
}

CodeLineSelection sel(int bi, int bo, int ei, int eo) => CodeLineSelection(
  baseIndex: bi,
  baseOffset: bo,
  extentIndex: ei,
  extentOffset: eo,
);

CodeLineSelection caret(int line, int offset) =>
    CodeLineSelection.collapsed(index: line, offset: offset);

CodeLineEditingController mc(String source) {
  final text = StringBuffer();
  final selections = <CodeLineSelection>[];
  var line = 0;
  var column = 0;
  int? primary;
  (int, int)? base;
  for (var i = 0; i < source.length; i++) {
    final unit = source[i];
    switch (unit) {
      case '|':
      case '¦':
        if (unit == '¦') primary = selections.length;
        selections.add(caret(line, column));
      case '«':
      case '⟪':
        base = (line, column);
      case '»':
      case '⟫':
        if (unit == '⟫') primary = selections.length;
        selections.add(sel(base!.$1, base.$2, line, column));
        base = null;
      case '\n':
        text.write(unit);
        line++;
        column = 0;
      default:
        text.write(unit);
        column++;
    }
  }
  final controller = CodeLineEditingController.fromText(text.toString());
  if (selections.isNotEmpty) {
    controller.setSelections(
      selections,
      primaryIndex: primary ?? selections.length - 1,
    );
  }
  return controller;
}

String marked(CodeLineEditingController controller) {
  final lines = controller.text.split(controller.options.lineBreak.value);
  final markers = <int, List<(int, String)>>{};
  void mark(CodeLinePosition position, String symbol) {
    markers.putIfAbsent(controller.docLineOf(position.index), () => []).add((
      position.offset,
      symbol,
    ));
  }

  final selections = controller.selections;
  for (var i = 0; i < selections.items.length; i++) {
    final selection = selections.items[i];
    final primary = i == selections.primaryIndex;
    if (selection.isCollapsed) {
      mark(selection.base, primary ? '¦' : '|');
    } else {
      mark(selection.start, primary ? '⟪' : '«');
      mark(selection.end, primary ? '⟫' : '»');
    }
  }
  for (final entry in markers.entries) {
    var line = lines[entry.key];
    for (final (column, marker) in entry.value.reversed) {
      line = line.replaceRange(column, column, marker);
    }
    lines[entry.key] = line;
  }
  return lines.join(controller.options.lineBreak.value);
}

String applySequential(String text, List<CodeTextEdit> edits) {
  for (final edit in edits) {
    final lines = text.split('\n');
    int offset(int line, int column) {
      return lines
          .take(line)
          .fold<int>(column, (total, line) => total + line.length + 1);
    }

    text = text.replaceRange(
      offset(edit.startLine, edit.startCharacter),
      offset(edit.endLine, edit.endCharacter),
      edit.text,
    );
  }
  return text;
}
