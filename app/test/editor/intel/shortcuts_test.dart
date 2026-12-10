import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/desktop/palette.dart';
import 'package:krill_app/editor/desktop/intel/editor_shortcuts.dart';
import 'package:krill_app/editor/desktop/intel/intel_commands.dart';
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/theme/tokens.dart';
import 'package:material_ui/material_ui.dart';

List<IntelCommand> _commands({
  bool editable = true,
  bool installed = true,
  Set<LspFeature> unsupported = const {},
}) => intelCommands(
  IntelContext(
    l10n: lookupAppLocalizations(const Locale('en')),
    actions: {for (final id in IntelAction.values) id: () {}},
    supports: (feature) => !unsupported.contains(feature),
    editable: editable,
    serverInstalled: installed,
    platform: TargetPlatform.macOS,
  ),
);

void main() {
  test('unsupported_feature_hidden_from_palette_menu_and_shortcut', () {
    final actions = _commands(unsupported: {LspFeature.rename});
    expect(
      actions.any((entry) => entry.id == IntelAction.rename.name),
      isFalse,
    );
    expect(
      actions.any(
        (entry) =>
            entry.key ==
            const SingleActivator(LogicalKeyboardKey.f6, shift: true),
      ),
      isFalse,
    );
  });

  test('editable_required_commands_hidden_when_read_only', () {
    final actions = _commands(editable: false);
    expect(actions.every((entry) => !entry.needsEditable), isTrue);
    expect(
      actions.any((entry) => entry.id == IntelAction.definition.name),
      isTrue,
    );
  });

  test(
    'not_installed_hides_all_lsp_commands_but_keeps_search_and_quick_open',
    () {
      expect(_commands(installed: false).map((entry) => entry.id), [
        IntelAction.quickOpen.name,
        IntelAction.search.name,
      ]);
    },
  );

  test('no_conflict_with_plan4_editor_shortcuts', () {
    (LogicalKeyboardKey, bool, bool, bool, bool) modifiers(
      SingleActivator key,
    ) => (key.trigger, key.control, key.shift, key.alt, key.meta);
    final existing = EditorShortcuts.all.map(modifiers).toSet();
    final keys = _commands()
        .map((entry) => entry.key)
        .whereType<SingleActivator>()
        .map(modifiers)
        .toSet();
    expect(keys.intersection(existing), isEmpty);
  });

  test('f2_moves_to_next_problem_wrapping', () {
    const issues = [Pos(0, 3), Pos(1, 1), Pos(8, 2)];
    final next = nextProblemPosition(issues, const Pos(8, 2), forward: true)!;
    final previous = nextProblemPosition(
      issues,
      const Pos(0, 3),
      forward: false,
    )!;
    expect((next.line, next.character), (0, 3));
    expect((previous.line, previous.character), (8, 2));
  });

  testWidgets('palette_lists_editor_group_commands_with_key_hints', (
    tester,
  ) async {
    final command = _commands().firstWhere(
      (action) => action.id == IntelAction.quickOpen.name,
    );
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: CommandPalette(
            entries: [
              PaletteEntry(
                group: PaletteGroup.editor,
                title: command.label,
                hint: command.hint,
                action: command.run,
              ),
            ],
            onClose: () {},
          ),
        ),
      ),
    );
    expect(find.text('Editor'), findsOneWidget);
    expect(find.text('⌘P'), findsOneWidget);
  });

  testWidgets('shortcuts_only_when_editor_focused_terminal_gets_keys', (
    tester,
  ) async {
    final editor = FocusNode();
    final terminal = FocusNode();
    final dispatched = <String>[];
    var terminalKeys = 0;
    final manager = FocusManager.instance;
    KeyEventResult route(KeyEvent event) {
      final command = intelCommandForEvent(
        _commands,
        event,
        HardwareKeyboard.instance,
        editorFocused: editor.hasPrimaryFocus,
      );
      if (command == null) return KeyEventResult.ignored;
      dispatched.add(command.id);
      return KeyEventResult.handled;
    }

    manager.addEarlyKeyEventHandler(route);
    try {
      await tester.pumpWidget(
        MaterialApp(
          home: Column(
            children: [
              Focus(focusNode: editor, child: const SizedBox()),
              Focus(
                focusNode: terminal,
                onKeyEvent: (_, event) {
                  if (event is KeyDownEvent &&
                      event.logicalKey == LogicalKeyboardKey.keyP) {
                    terminalKeys++;
                  }
                  return KeyEventResult.ignored;
                },
                child: const SizedBox(),
              ),
            ],
          ),
        ),
      );
      terminal.requestFocus();
      await tester.pump();
      await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyP);
      await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
      expect(terminalKeys, 1);
      expect(dispatched, isEmpty);
      editor.requestFocus();
      await tester.pump();
      await tester.sendKeyDownEvent(LogicalKeyboardKey.metaLeft);
      await tester.sendKeyEvent(LogicalKeyboardKey.keyP);
      await tester.sendKeyUpEvent(LogicalKeyboardKey.metaLeft);
      expect(dispatched, [IntelAction.quickOpen.name]);
      expect(terminalKeys, 1);
    } finally {
      manager.removeEarlyKeyEventHandler(route);
      await tester.pumpWidget(const SizedBox());
      editor.dispose();
      terminal.dispose();
    }
  });
}
