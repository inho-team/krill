import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:xterm_plus/xterm_plus.dart' show TerminalKey;

import '../l10n/app_localizations.dart';
import '../terminal/terminal_pane.dart';
import '../theme/tokens.dart';

enum KeyLatch { off, next, locked }

class MobileModifiers extends ChangeNotifier {
  KeyLatch ctrl = KeyLatch.off;
  KeyLatch alt = KeyLatch.off;

  void toggleCtrl() {
    ctrl = _cycle(ctrl);
    notifyListeners();
  }

  void toggleAlt() {
    alt = _cycle(alt);
    notifyListeners();
  }

  KeyLatch _cycle(KeyLatch value) =>
      KeyLatch.values[(value.index + 1) % KeyLatch.values.length];

  (bool, bool) take() {
    final active = (ctrl != KeyLatch.off, alt != KeyLatch.off);
    var changed = false;
    if (ctrl == KeyLatch.next) {
      ctrl = KeyLatch.off;
      changed = true;
    }
    if (alt == KeyLatch.next) {
      alt = KeyLatch.off;
      changed = true;
    }
    if (changed) notifyListeners();
    return active;
  }

  String transform(String text) {
    final (control, meta) = take();
    if (text.isEmpty || text.startsWith('\x1b')) return text;
    final first = text.codeUnitAt(0);
    final mapped = switch (first) {
      >= 65 && <= 95 => first & 31,
      >= 97 && <= 122 => first & 31,
      32 || 64 => 0,
      63 => 127,
      _ => first,
    };
    final content = control
        ? String.fromCharCode(mapped) + text.substring(1)
        : text;
    return meta ? '\x1b$content' : content;
  }
}

class KeyBar extends StatelessWidget {
  const KeyBar({
    super.key,
    required this.enabled,
    required this.controls,
    required this.modifiers,
    required this.onCompose,
  });

  final bool enabled;
  final PhoneTerminalControls controls;
  final MobileModifiers modifiers;
  final VoidCallback onCompose;

  void sendKey(TerminalKey key) {
    final (ctrl, alt) = modifiers.take();
    controls.key(key, ctrl: ctrl, alt: alt);
  }

  Future<void> _paste() async {
    final text = (await Clipboard.getData(Clipboard.kTextPlain))?.text;
    if (text != null) controls.paste(text);
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    return ColoredBox(
      color: KrillColors.surfaceChrome,
      child: Row(
        children: [
          Expanded(
            child: SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: ListenableBuilder(
                listenable: modifiers,
                builder: (_, _) => Row(
                  children: [
                    _key(copy.m3_key_esc, TerminalKey.escape),
                    _latch(
                      copy.m3_key_ctrl,
                      modifiers.ctrl,
                      modifiers.toggleCtrl,
                      copy,
                    ),
                    _latch(
                      copy.m3_key_alt,
                      modifiers.alt,
                      modifiers.toggleAlt,
                      copy,
                    ),
                    _key(copy.m3_key_tab, TerminalKey.tab),
                    _arrow(
                      copy.m3_key_up,
                      Icons.keyboard_arrow_up,
                      TerminalKey.arrowUp,
                    ),
                    _arrow(
                      copy.m3_key_down,
                      Icons.keyboard_arrow_down,
                      TerminalKey.arrowDown,
                    ),
                    _arrow(
                      copy.m3_key_left,
                      Icons.keyboard_arrow_left,
                      TerminalKey.arrowLeft,
                    ),
                    _arrow(
                      copy.m3_key_right,
                      Icons.keyboard_arrow_right,
                      TerminalKey.arrowRight,
                    ),
                    IconButton(
                      tooltip: copy.m3_key_paste,
                      onPressed: enabled ? _paste : null,
                      icon: const Icon(Icons.content_paste),
                    ),
                  ],
                ),
              ),
            ),
          ),
          IconButton(
            tooltip: copy.m3_key_compose,
            onPressed: enabled ? onCompose : null,
            icon: const Icon(Icons.edit_outlined),
          ),
          IconButton(
            tooltip: MediaQuery.viewInsetsOf(context).bottom > 0
                ? copy.m3_key_keyboard_hide
                : copy.m3_key_keyboard_show,
            onPressed: enabled ? controls.toggleKeyboard : null,
            icon: const Icon(Icons.keyboard),
          ),
          _arrow(copy.m3_key_enter, Icons.keyboard_return, TerminalKey.enter),
        ],
      ),
    );
  }

  Widget _key(String label, TerminalKey key) => TextButton(
    style: TextButton.styleFrom(minimumSize: const Size(48, 48)),
    onPressed: enabled ? () => sendKey(key) : null,
    child: Text(label),
  );

  Widget _arrow(String label, IconData icon, TerminalKey key) => IconButton(
    tooltip: label,
    constraints: const BoxConstraints(minWidth: 48, minHeight: 48),
    onPressed: enabled ? () => sendKey(key) : null,
    icon: Icon(icon),
  );

  Widget _latch(
    String label,
    KeyLatch state,
    VoidCallback toggle,
    AppLocalizations copy,
  ) => Semantics(
    selected: state != KeyLatch.off,
    value: switch (state) {
      KeyLatch.off => null,
      KeyLatch.next => copy.m3_key_latch_next,
      KeyLatch.locked => copy.m3_key_latch_locked,
    },
    child: TextButton(
      style: TextButton.styleFrom(
        minimumSize: const Size(48, 48),
        backgroundColor: state == KeyLatch.off
            ? null
            : KrillColors.overlaySelected,
      ),
      onPressed: enabled ? toggle : null,
      child: Text(state == KeyLatch.locked ? '$label ·' : label),
    ),
  );
}
