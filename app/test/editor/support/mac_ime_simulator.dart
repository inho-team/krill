import 'package:flutter/services.dart';

class CapturingInputControl with TextInputControl {
  DeltaTextInputClient? client;
  TextEditingValue value = TextEditingValue.empty;

  @override
  void attach(TextInputClient client, TextInputConfiguration configuration) {
    this.client = client as DeltaTextInputClient;
  }

  @override
  void detach(TextInputClient client) {
    if (identical(this.client, client)) this.client = null;
  }

  @override
  void setEditingState(TextEditingValue value) {
    this.value = value;
  }

  void update(TextEditingDelta delta) {
    value = delta.apply(value);
    client!.updateEditingValueWithDeltas([delta]);
  }
}

class MacImeSimulator {
  MacImeSimulator(this.control);
  final CapturingInputControl control;

  void setMarkedText(String text) => _replace(text, marked: true);
  void insertText(String text) => _replace(text, marked: false);
  void cancel() => _replace('', marked: false);

  void _replace(String text, {required bool marked}) {
    final before = control.value;
    final range = before.composing.isValid && !before.composing.isCollapsed
        ? before.composing
        : TextRange(start: before.selection.start, end: before.selection.end);
    final extent = range.start + text.length;
    control.update(
      TextEditingDeltaReplacement(
        oldText: before.text,
        replacementText: text,
        replacedRange: range,
        selection: TextSelection.collapsed(offset: extent),
        composing: marked
            ? TextRange(start: range.start, end: extent)
            : TextRange.empty,
      ),
    );
  }
}

void koreanSentenceScript(MacImeSimulator ime) {
  for (final syllable in [
    ['ㅎ', '하', '한'],
    ['ㄱ', '그', '글'],
    ['ㅇ', '이', '입'],
    ['ㄹ', '려', '력'],
  ]) {
    for (final marked in syllable) {
      ime.setMarkedText(marked);
    }
    ime.insertText(syllable.last);
    if (syllable.last == '글') ime.insertText(' ');
  }
}
