import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('native_menu_only_retains_system_and_clipboard_shortcuts', () {
    final xib = File('macos/Runner/Base.lproj/MainMenu.xib').readAsStringSync();
    final menuItems = RegExp(r'<menuItem\s[^>]*keyEquivalent="([^"]+)"[^>]*>');
    expect(
      menuItems.allMatches(xib).map((match) => match.group(1)),
      unorderedEquals(['q', 'h', 'm', 'c', 'v']),
    );
  });
}
