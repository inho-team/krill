import 'package:flutter_test/flutter_test.dart';
import 'package:re_editor/re_editor.dart';

import 'support.dart';

void main() {
  test('normalize_sorts_and_merges_overlaps', () {
    final selections = CodeLineSelections.normalize([
      sel(0, 5, 0, 8),
      sel(0, 1, 0, 1),
      sel(0, 6, 0, 9),
    ], 2);
    expect(selections.items, [sel(0, 1, 0, 1), sel(0, 5, 0, 9)]);
    expect(selections.primaryIndex, 1);
  });

  test('normalize_keeps_touching_ranges_apart', () {
    final selections = CodeLineSelections.normalize([
      sel(0, 0, 0, 2),
      sel(0, 2, 0, 4),
    ], 1);
    expect(selections.items, hasLength(2));
  });

  test('normalize_merges_caret_touching_range', () {
    final selections = CodeLineSelections.normalize([
      sel(0, 0, 0, 2),
      caret(0, 2),
    ], 0);
    expect(selections.items, [sel(0, 0, 0, 2)]);
  });

  test('normalize_preserves_primary_direction_across_merges', () {
    final selections = CodeLineSelections.normalize([
      sel(0, 0, 0, 3),
      sel(0, 6, 0, 2),
      sel(0, 4, 0, 8),
    ], 1);
    expect(selections.primary, sel(0, 8, 0, 0));
    expect(() => selections.items.add(caret(0, 9)), throwsUnsupportedError);
  });

  test('copyWith_selection_only_collapses_to_single', () {
    final c = mc('a|b¦c');
    c.value = c.value.copyWith(selection: caret(0, 0));
    expect(c.hasMultipleSelections, isFalse);
    expect(c.selection, caret(0, 0));
  });

  test('marked_roundtrip', () {
    expect(marked(mc('ab|c\n«de»f¦')), 'ab|c\n«de»f¦');
  });

  test('toggleCaretAt_adds_then_removes', () {
    final c = mc('ab¦c\ndef');
    const position = CodeLinePosition(index: 1, offset: 1);
    expect(c.toggleCaretAt(position), isTrue);
    expect(marked(c), 'ab|c\nd¦ef');
    expect(c.toggleCaretAt(position), isFalse);
    expect(marked(c), 'ab¦c\ndef');
  });

  test('setSelections_caps_at_limit', () {
    final c = mc('x\n' * 20000);
    c.setSelections([for (var i = 0; i < 20000; i++) caret(i, 0)]);
    expect(c.selections.items, hasLength(kCodeMaxSelections));
    expect(c.canUndo, isFalse);
  });

  test('undo_restores_all_selections', () {
    const original = 'a|b\nc¦d\ne|f';
    final c = mc(original);
    c.replaceSelection('x');
    c.undo();
    expect(marked(c), original);
  });
}
