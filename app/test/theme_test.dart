import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/theme/tokens.dart';

void main() {
  test('tokens_match_design_md', () {
    expect(KrillColors.surfaceCanvas.toARGB32(), 0xff131518);
    expect(KrillColors.statusBlocked.toARGB32(), 0xfff0705f);
    expect(KrillColors.statusDone.toARGB32(), 0xff76a8ff);
    expect(KrillColors.accentBase.toARGB32(), 0xff96b2d7);
    expect(KrillColors.textPrimary.toARGB32(), 0xffeeeeef);
  });

  test('terminal_style_uses_jetbrains_mono_14', () {
    expect(KrillType.terminal.fontFamily, 'JetBrains Mono');
    expect(KrillType.terminal.fontSize, 14);
    expect(KrillType.terminal.fontFamilyFallback, contains('Pretendard'));
  });

  test('ko_and_en_have_same_keys', () {
    Set<String> keys(String locale) {
      final contents = File('lib/l10n/app_$locale.arb').readAsStringSync();
      return (jsonDecode(contents) as Map<String, dynamic>).keys.toSet();
    }

    expect(keys('ko'), keys('en'));
  });
}
