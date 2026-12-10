import 'package:flutter_test/flutter_test.dart';
import 'package:re_editor/re_editor.dart';

import 'support.dart';

void main() {
  test(
    'line-preserving edit keeps uneven segment boundaries and undo state',
    () {
      final original = CodeLines([
        for (final (prefix, size) in [('한', 11), ('😀', 17), ('bc', 9)])
          CodeLineSegment.of(
            codeLines: [for (var i = 0; i < size; i++) CodeLine('$prefix$i')],
          ),
      ]);
      final c = CodeLineEditingController(codeLines: original);
      c.setSelections([
        caret(2, 1),
        sel(25, 3, 25, 2),
        caret(25, 0),
      ], primaryIndex: 1);
      final before = c.value;
      final originalText = c.text;
      c.replaceSelection('X');
      expect(c.text, applySequential(originalText, c.lastEditBatch!.edits));
      expect(c.codeLines[2].text, '한X2');
      expect(c.codeLines[25].text, 'X😀X4');
      expect(c.selections.items, [caret(2, 2), caret(25, 1), caret(25, 4)]);
      expect(c.selections.primaryIndex, 2);
      expect(c.codeLines.segments.map((s) => s.length), [11, 17, 9]);
      expect(
        c.codeLines.segments.last.codeLines,
        same(original.segments.last.codeLines),
      );
      final after = c.text;
      c.undo();
      expect(c.value, before);
      expect(applySequential(after, c.lastEditBatch!.edits), originalText);
    },
  );

  test('100 scattered carets preserve text and selection on insert and delete', () {
    final text = List.generate(10000, (i) => '    let 수$i = "😀";').join('\n');
    final c = mc(text);
    final selections = [for (var i = 50; i < 10000; i += 100) caret(i, 4)];
    c.setSelections(selections);
    final inserted = <int>[];
    final deleted = <int>[];
    for (var i = 0; i < 81; i++) {
      final watch = Stopwatch()..start();
      c.replaceSelection('x');
      watch.stop();
      if (i >= 20) inserted.add(watch.elapsedMicroseconds);
      watch
        ..reset()
        ..start();
      c.deleteBackward();
      watch.stop();
      if (i >= 20) deleted.add(watch.elapsedMicroseconds);
    }
    inserted.sort();
    deleted.sort();
    // ignore: avoid_print
    print(
      '100 caret medians: insert ${inserted[30]} µs, delete ${deleted[30]} µs',
    );
    expect(c.text, text);
    expect(c.selections.items, selections);
    expect(c.lastEditBatch!.edits, hasLength(100));
  });

  test('insert_at_three_carets_same_and_other_lines', () {
    final c = mc('a|b|c\nd¦e');
    c.replaceSelection('X');
    expect(marked(c), 'aX|bX|c\ndX¦e');
    expect(c.lastEditBatch!.edits.map((e) => (e.startLine, e.startCharacter)), [
      (1, 1),
      (0, 2),
      (0, 1),
    ]);
  });

  test('batch_applies_sequentially_to_old_text', () {
    final c = mc('ab|c\n«de»f\n¦g');
    final before = c.text;
    c.replaceSelection('한\n');
    expect(applySequential(before, c.lastEditBatch!.edits), c.text);
  });

  test('one_undo_node_and_inverse_batch', () {
    final c = mc('a|b\nc¦d');
    c.replaceSelection('Z');
    c.undo();
    expect(marked(c), 'a|b\nc¦d');
    expect(applySequential('aZb\ncZd', c.lastEditBatch!.edits), 'ab\ncd');
    expect(c.canUndo, isFalse);
    c.redo();
    expect(marked(c), 'aZ|b\ncZ¦d');
    expect(c.lastEditBatch!.edits, hasLength(2));
  });

  test('backspace_merges_carets_that_meet', () {
    final c = mc('a|b¦c');
    c.deleteBackward();
    expect(marked(c), '¦c');
    expect(c.hasMultipleSelections, isFalse);
    c.undo();
    expect(applySequential('c', c.lastEditBatch!.edits), 'abc');
  });

  test('parity_with_upstream_single_cursor', () {
    final cases = <(String, void Function(CodeLineEditingController))>[
      ('a¦bc', (c) => c.replaceSelection('한')),
      ('a⟪b\nc⟫d', (c) => c.replaceSelection('X\nY')),
      ('¦abc', (c) => c.deleteBackward()),
      ('abc\n¦def', (c) => c.deleteBackward()),
      ('f(¦)', (c) => c.deleteBackward()),
      ('    ¦a', (c) => c.deleteBackward()),
      ('a👍🏽¦', (c) => c.deleteBackward()),
      ('a¦👍🏽', (c) => c.deleteForward()),
      ('abc¦\ndef', (c) => c.deleteForward()),
      ('¦    a', (c) => c.deleteForward()),
      ('ab¦ cd', (c) => c.deleteWordBackward()),
      ('ab ¦cd', (c) => c.deleteWordForward()),
      ('a⟪bc⟫d', (c) => c.deleteSelection()),
      ('a¦bc', (c) => c.transposeCharacters()),
      ('abc¦', (c) => c.transposeCharacters()),
      ('a\n¦bc', (c) => c.transposeCharacters()),
    ];
    for (final (input, op) in cases) {
      final single = mc(input);
      final engine = mc(input);
      op(single);
      engine.debugRunMultiEngine(() => op(engine));
      expect(marked(engine), marked(single), reason: input);
    }
  });

  test('single_cursor_keeps_plan4_batch', () {
    final c = mc('a¦b');
    c.replaceSelection('X');
    expect(c.lastEditBatch!.edits, hasLength(1));
    expect(applySequential('ab', c.lastEditBatch!.edits), 'aXb');
  });

  test('fold_touch_expands_only_touched_chunk', () {
    final original = List.generate(13, (i) => '$i').join('\n');
    final c = mc(original);
    c.collapseChunk(8, 11);
    c.collapseChunk(2, 6);
    c.setSelections([
      caret(c.displayLineOf(6), 0),
      caret(c.displayLineOf(12), 1),
    ], primaryIndex: 1);
    c.deleteBackward();
    expect(c.codeLines[c.displayLineOf(2)].chunkParent, isFalse);
    expect(c.codeLines[c.displayLineOf(7)].chunkParent, isTrue);
    final edits = c.lastEditBatch!.edits;
    expect(edits.map((e) => (e.startLine, e.endLine)), [(12, 12), (5, 6)]);
    expect(applySequential(original, edits), c.text);
    c.undo();
    expect(c.codeLines[c.displayLineOf(2)].chunkParent, isTrue);
  });

  test('backspace_after_emoji_at_each_cursor', () {
    final c = mc('x👍🏽|\ny👍🏽¦');
    c.deleteBackward();
    expect(marked(c), 'x|\ny¦');
    expect(
      c.lastEditBatch!.edits.map((e) => e.endCharacter - e.startCharacter),
      [4, 4],
    );
  });

  test('overlapping_deletes_on_same_line_clip', () {
    final c = mc('(|)¦x');
    c.deleteBackward();
    expect(marked(c), '¦x');
    expect(applySequential('()x', c.lastEditBatch!.edits), 'x');
  });

  test('explicit_replacement_edits_only_the_given_range', () {
    final c = mc('a|b\nc¦d');
    c.replaceSelection('XY', sel(1, 0, 1, 1));
    expect(marked(c), 'a|b\nXY¦d');
    expect(c.lastEditBatch!.edits, hasLength(1));
  });

  test('local_edits_keep_secondary_carets', () {
    final c = mc('ab|\ncd¦');
    c.applyLocalEdits(
      [const CodeTextEdit(1, 0, 1, 2, 'xyz')],
      caretAfter: (line: 1, character: 3),
    );
    expect(marked(c), 'ab|\nxyz¦');
    expect(c.lastEditBatch!.edits, hasLength(1));
    c.undo();
    expect(marked(c), 'ab|\ncd¦');
  });

  test('external_edits_map_all_selections', () {
    final c = mc('a|b\nc¦d');
    c.applyExternalEdits([const CodeTextEdit(0, 0, 0, 0, 'xx')]);
    expect(marked(c), 'xxa|b\nc¦d');
    expect(c.lastEditBatch, isNull);
    expect(c.canUndo, isFalse);
  });

  test('engine_1000_carets_10k_lines_under_50ms', () {
    final c = mc(List.filled(10000, 'abc').join('\n'));
    c.setSelections([for (var i = 0; i < 10000; i += 10) caret(i, 1)]);
    // Warm the debug VM and use the median to avoid sampling a scheduler pause.
    c.replaceSelection('x');
    c.undo();
    final samples = <int>[];
    for (var i = 0; i < 3; i++) {
      final watch = Stopwatch()..start();
      c.replaceSelection('x');
      watch.stop();
      samples.add(watch.elapsedMilliseconds);
      expect(c.lastEditBatch?.edits, hasLength(1000));
      c.undo();
    }
    samples.sort();
    expect(samples[1], lessThanOrEqualTo(50), reason: 'Milliseconds: $samples');
  });
}
