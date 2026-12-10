import 'dart:convert';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/theme/tokens.dart';

void main() {
  test('syntax_colors_meet_contrast_on_sheet', () {
    final background = KrillColors.surfaceSheet.computeLuminance();
    for (final entry in KrillEditorColors.syntax.entries) {
      final contrast =
          (entry.value.computeLuminance() + .05) / (background + .05);
      expect(contrast, greaterThanOrEqualTo(4.5), reason: entry.key);
    }
  });

  test('syntax_has_every_highlighter_kind', () {
    expect(KrillEditorColors.syntax.keys.toSet(), {
      'keyword',
      'string',
      'comment',
      'type',
      'function',
      'variable',
      'number',
      'operator',
      'punctuation',
      'constant',
      'property',
      'attribute',
    });
  });

  test('editor_type_is_jetbrains_mono_13', () {
    expect(KrillType.editor.fontFamily, 'JetBrains Mono');
    expect(KrillType.editor.fontFamilyFallback, ['Pretendard']);
    expect(KrillType.editor.fontSize, 13);
    expect(KrillType.editor.fontWeight, FontWeight.w500);
    expect(KrillType.editor.height, 1.4);
  });

  test('shortcuts_match_contract_table', () {
    expect(
      EditorShortcuts.deleteLine,
      const SingleActivator(LogicalKeyboardKey.keyK, meta: true, shift: true),
    );
    expect(
      EditorShortcuts.toggleComment,
      const SingleActivator(LogicalKeyboardKey.slash, meta: true),
    );
    expect(
      EditorShortcuts.moveLineUp,
      const SingleActivator(LogicalKeyboardKey.arrowUp, alt: true),
    );
    expect(
      EditorShortcuts.moveLineDown,
      const SingleActivator(LogicalKeyboardKey.arrowDown, alt: true),
    );
    expect(
      EditorShortcuts.duplicateLineUp,
      const SingleActivator(LogicalKeyboardKey.arrowUp, alt: true, shift: true),
    );
    expect(
      EditorShortcuts.duplicateLineDown,
      const SingleActivator(
        LogicalKeyboardKey.arrowDown,
        alt: true,
        shift: true,
      ),
    );
    for (final shortcut in EditorShortcuts.all) {
      expect(
        shortcut,
        isNot(const SingleActivator(LogicalKeyboardKey.keyD, meta: true)),
      );
      expect(
        shortcut,
        isNot(
          const SingleActivator(
            LogicalKeyboardKey.keyL,
            meta: true,
            shift: true,
          ),
        ),
      );
    }
  });

  test('ko_and_en_have_same_keys', () {
    Set<String> keys(String lang) =>
        (jsonDecode(File('lib/l10n/app_$lang.arb').readAsStringSync())
                as Map<String, dynamic>)
            .keys
            .where((key) => !key.startsWith('@'))
            .toSet();
    expect(keys('ko'), keys('en'));
    expect(
      keys('en'),
      containsAll(['editor_save', 'comment_send', 'history_title']),
    );
  });
}
