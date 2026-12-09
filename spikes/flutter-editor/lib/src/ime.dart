// ignore_for_file: deprecated_member_use
import 'package:flutter/services.dart';

/// A [TextInputControl] that records the attached client and its editing
/// state, so a test or the spike app can drive the client the way the macOS
/// engine would, without touching the real input method.
class CapturingInputControl with TextInputControl {
  TextInputClient? client;
  TextInputConfiguration? configuration;
  TextEditingValue value = TextEditingValue.empty;

  /// Bumped whenever the framework pushes a state, like the engine's
  /// `TextInput.setEditingState` handler replacing its model.
  int version = 0;

  @override
  void attach(TextInputClient client, TextInputConfiguration configuration) {
    this.client = client;
    this.configuration = configuration;
  }

  @override
  void detach(TextInputClient client) {
    if (identical(this.client, client)) {
      this.client = null;
    }
  }

  @override
  void setEditingState(TextEditingValue value) {
    this.value = value;
    version++;
  }
}

/// Mirrors the engine's `TextInputModel` and `FlutterTextInputPlugin.mm`
/// (macOS) closely enough to replay NSTextInputClient calls as the deltas the
/// framework would receive. Offsets are UTF-16 code units, like the engine.
///
/// Source: flutter/flutter engine/src/flutter/shell/platform/darwin/macos/
/// framework/Source/FlutterTextInputPlugin.mm (setMarkedText, insertText,
/// unmarkText) and shell/platform/common/text_input_model.cc.
class MacImeSimulator {
  MacImeSimulator(this.control);

  final CapturingInputControl control;

  /// Every delta sent, in order, for the report.
  final List<Map<String, Object?>> log = <Map<String, Object?>>[];

  int _synced = -1;
  late String _text;
  late int _selBase;
  late int _selExtent;
  bool _composing = false;
  int _compStart = 0;
  int _compEnd = 0;

  /// Pulls the framework's last posted state into the model, like the engine
  /// does on `TextInput.setEditingState`. Between such pushes the model keeps
  /// its own state, because the framework does not echo states it received
  /// as deltas.
  void sync() {
    if (_synced == control.version) return;
    _synced = control.version;
    final value = control.value;
    _text = value.text;
    _selBase = value.selection.baseOffset < 0 ? 0 : value.selection.baseOffset;
    _selExtent =
        value.selection.extentOffset < 0 ? 0 : value.selection.extentOffset;
    final composing = value.composing;
    if (composing.isValid && !composing.isCollapsed) {
      _composing = true;
      _compStart = composing.start;
      _compEnd = composing.end;
    } else {
      _composing = false;
      _compStart = 0;
      _compEnd = 0;
    }
  }

  int get _selStart => _selBase < _selExtent ? _selBase : _selExtent;
  int get _selEnd => _selBase < _selExtent ? _selExtent : _selBase;

  /// NSTextInputClient `setMarkedText:selectedRange:replacementRange:` with
  /// the caret at the end of the marked text.
  void setMarkedText(String marked) {
    sync();
    final before = _text;
    if (!_composing) {
      _composing = true;
      _compStart = _selStart;
      _compEnd = _selStart;
    }
    final compBeforeStart = _compStart;
    final compBeforeEnd = _compEnd;
    final selCollapsed = _selBase == _selExtent;
    final replacedStart = selCollapsed ? compBeforeStart : _selStart;
    final replacedEnd = selCollapsed ? compBeforeEnd : _selEnd;
    if (!(marked.isEmpty && _compStart == _compEnd)) {
      final deleteStart = _compStart == _compEnd ? _selStart : _compStart;
      final deleteEnd = _compStart == _compEnd ? _selEnd : _compEnd;
      _text = _text.replaceRange(deleteStart, deleteEnd, marked);
      _compEnd = _compStart + marked.length;
      _selBase = _selExtent = _compStart + marked.length;
    }
    _send(before, replacedStart, replacedEnd, marked);
  }

  /// NSTextInputClient `insertText:replacementRange:` with NSNotFound range.
  void insertText(String text) {
    sync();
    if (_composing && !(_compStart == _selStart && _compEnd == _selEnd)) {
      _selBase = _selExtent = _compStart;
    }
    final oldSelStart = _selStart;
    final oldSelEnd = _selEnd;
    final compBeforeStart = _compStart;
    final compBeforeEnd = _compEnd;
    final before = _text;
    // TextInputModel::AddText
    if (_selBase != _selExtent) {
      _text = _text.replaceRange(_selStart, _selEnd, '');
      _selBase = _selExtent = oldSelStart;
      if (_composing) {
        _compStart = _compEnd = oldSelStart;
      }
    }
    if (_composing) {
      _text = _text.replaceRange(_compStart, _compEnd, '');
      _selBase = _selExtent = _compStart;
      _compEnd = _compStart + text.length;
    }
    final position = _selBase;
    _text = _text.replaceRange(position, position, text);
    _selBase = _selExtent = position + text.length;
    int replacedStart;
    int replacedEnd;
    if (_composing) {
      replacedStart = compBeforeStart;
      replacedEnd = compBeforeEnd;
      _commitAndEnd();
    } else {
      replacedStart = oldSelStart;
      replacedEnd = oldSelEnd;
    }
    _send(before, replacedStart, replacedEnd, text);
  }

  /// NSTextInputClient `unmarkText`.
  void unmarkText() {
    sync();
    _commitAndEnd();
    _send(_text, -1, -1, '');
  }

  void _commitAndEnd() {
    if (_compStart != _compEnd) {
      _compStart = _compEnd;
      _selBase = _selExtent = _compEnd;
    }
    _composing = false;
    _compStart = 0;
    _compEnd = 0;
  }

  void _send(String oldText, int start, int end, String deltaText) {
    final json = <String, Object?>{
      'oldText': oldText,
      'deltaText': deltaText,
      'deltaStart': start,
      'deltaEnd': end,
      'selectionBase': _selBase,
      'selectionExtent': _selExtent,
      'selectionAffinity': 'TextAffinity.downstream',
      'selectionIsDirectional': false,
      'composingBase': _composing ? _compStart : -1,
      'composingExtent': _composing ? _compEnd : -1,
    };
    log.add(json);
    final client = control.client;
    if (client is! DeltaTextInputClient) {
      throw StateError('editor is not attached as a delta client');
    }
    client.updateEditingValueWithDeltas(<TextEditingDelta>[
      TextEditingDelta.fromJSON(json),
    ]);
  }
}

/// One scripted NSTextInputClient call from the Korean 2-set input method.
typedef ImeCall = void Function(MacImeSimulator ime);

/// The calls macOS 두벌식 makes for `한글 입력 테스트` followed by a space:
/// a syllable that cannot take the next consonant is committed with
/// `insertText` and the consonant starts a new marked syllable.
List<(String, ImeCall)> koreanSentenceScript() {
  ImeCall mark(String s) => (ime) => ime.setMarkedText(s);
  ImeCall insert(String s) => (ime) => ime.insertText(s);
  return <(String, ImeCall)>[
    ('g', mark('ㅎ')), ('k', mark('하')), ('s', mark('한')),
    ('r', insert('한')), ('r', mark('ㄱ')), ('m', mark('그')), ('f', mark('글')),
    ('space', insert('글')), ('space', insert(' ')),
    ('d', mark('ㅇ')), ('l', mark('이')), ('q', mark('입')),
    ('f', insert('입')), ('f', mark('ㄹ')), ('u', mark('려')), ('r', mark('력')),
    ('space', insert('력')), ('space', insert(' ')),
    ('x', mark('ㅌ')), ('p', mark('테')), ('t', mark('텟')),
    ('m', insert('테')), ('m', mark('스')), ('x', mark('슽')),
    ('m', insert('스')), ('m', mark('트')),
    ('space', insert('트')), ('space', insert(' ')),
  ];
}
