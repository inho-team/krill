import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../../intel/word_range.dart';
import '../../protocol.dart';
import 'intel_commands.dart';

IntelCommand? intelCommandForEvent(
  List<IntelCommand> Function() commands,
  KeyEvent event,
  HardwareKeyboard keyboard, {
  required bool editorFocused,
}) {
  if (!editorFocused || event is! KeyDownEvent) return null;
  final key = event.logicalKey;
  if (!keyboard.isControlPressed &&
      !keyboard.isMetaPressed &&
      !keyboard.isAltPressed &&
      key != LogicalKeyboardKey.f2 &&
      key != LogicalKeyboardKey.f6) {
    return null;
  }
  final entries = commands();
  if (const SingleActivator(
    LogicalKeyboardKey.space,
    control: true,
    includeRepeats: false,
  ).accepts(event, keyboard)) {
    return entries
        .where((command) => command.id == IntelAction.completion.name)
        .firstOrNull;
  }
  return entries
      .where((command) => command.key?.accepts(event, keyboard) ?? false)
      .firstOrNull;
}

Pos? nextProblemPosition(
  Iterable<Pos> diagnostics,
  Pos caret, {
  required bool forward,
}) {
  final positions = diagnostics.toList()..sort(comparePositions);
  if (positions.isEmpty) return null;
  return forward
      ? positions
                .where((pos) => comparePositions(pos, caret) > 0)
                .firstOrNull ??
            positions.first
      : positions.reversed
                .where((pos) => comparePositions(pos, caret) < 0)
                .firstOrNull ??
            positions.last;
}
