import 'package:material_ui/material_ui.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'package:re_editor/re_editor.dart';

import 'checklist.dart';
import 'scenarios.dart';

void main() => runApp(const MaterialApp(home: SpikeEditor()));

class SpikeEditor extends StatefulWidget {
  const SpikeEditor({super.key});

  @override
  State<SpikeEditor> createState() => _SpikeEditorState();
}

class _SpikeEditorState extends State<SpikeEditor> {
  final _scroll = CodeScrollController();
  final _toolbar = MobileSelectionToolbarController(builder: _buildToolbar);
  CodeLineEditingController? _document;
  Measurements? _measurements;
  bool _measuring = false;
  bool _underline = true;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _measurements ??= Measurements(View.of(context).display.refreshRate);
  }

  @override
  void dispose() {
    _toolbar.hide(context);
    _document?.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _replaceDocument(CodeLineEditingController? document) async {
    if (!mounted) {
      document?.dispose();
      return;
    }
    final previous = _document;
    _toolbar.hide(context);
    setState(() => _document = document);
    await SchedulerBinding.instance.endOfFrame;
    previous?.dispose();
  }

  Future<double> _open() async {
    await _replaceDocument(null);
    final watch = Stopwatch()..start();
    final text = await rootBundle.loadString(
      'assets/fixture_10k.rs',
      cache: false,
    );
    await _replaceDocument(CodeLineEditingController.fromText(text));
    return watch.elapsedMicroseconds / 1000;
  }

  void _goTo(int line, [int? column]) {
    final doc = _document!;
    final offset = column ?? doc.codeLines[line].text.length ~/ 2;
    doc.selection = CodeLineSelection.collapsed(index: line, offset: offset);
    _scroll.makeCenterIfInvisible(
      CodeLinePosition(index: line, offset: offset),
    );
  }

  void _goToLiteral() {
    final doc = _document!;
    const literal = '    let s = "";';
    const line = 5000;
    final original = doc.codeLines[line].text;
    if (!original.contains('let s = "')) {
      doc.replaceSelection(
        literal,
        CodeLineSelection(
          baseIndex: line,
          baseOffset: 0,
          extentIndex: line,
          extentOffset: original.length,
        ),
      );
    }
    _goTo(line, literal.indexOf('"') + 1);
  }

  Future<void> _measure(Future<void> Function(Measurements) action) async {
    setState(() => _measuring = true);
    try {
      await action(_measurements!);
    } finally {
      if (mounted) setState(() => _measuring = false);
    }
  }

  static Widget _buildToolbar({
    required BuildContext context,
    required TextSelectionToolbarAnchors anchors,
    required CodeLineEditingController controller,
    required VoidCallback onDismiss,
    required VoidCallback onRefresh,
  }) {
    VoidCallback action(VoidCallback edit) => () {
      edit();
      onDismiss();
    };

    return AdaptiveTextSelectionToolbar.buttonItems(
      anchors: anchors,
      buttonItems: [
        if (!controller.selection.isCollapsed) ...[
          ContextMenuButtonItem(
            type: ContextMenuButtonType.cut,
            onPressed: action(controller.cut),
          ),
          ContextMenuButtonItem(
            type: ContextMenuButtonType.copy,
            onPressed: action(controller.copy),
          ),
        ],
        ContextMenuButtonItem(
          type: ContextMenuButtonType.paste,
          onPressed: action(controller.paste),
        ),
      ],
    );
  }

  TextSpan _span({
    required BuildContext context,
    required int index,
    required CodeLine codeLine,
    required TextSpan textSpan,
    required TextStyle style,
  }) {
    final doc = _document!;
    final range = doc.composing;
    final text = codeLine.text;
    if (!_underline ||
        doc.selection.extentIndex != index ||
        !range.isValid ||
        range.isCollapsed ||
        range.end > text.length) {
      return textSpan;
    }
    return TextSpan(
      style: textSpan.style,
      children: [
        TextSpan(text: text.substring(0, range.start)),
        TextSpan(
          text: text.substring(range.start, range.end),
          style: const TextStyle(decoration: TextDecoration.underline),
        ),
        TextSpan(text: text.substring(range.end)),
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    final doc = _document;
    return Scaffold(
      appBar: AppBar(
        title: const Text('모바일 편집기 시험'),
        actions: [
          TextButton(
            onPressed: _measuring
                ? null
                : () => Navigator.of(context).push(
                    MaterialPageRoute<void>(builder: (_) => const Checklist()),
                  ),
            child: const Text('체크리스트'),
          ),
        ],
      ),
      body: SafeArea(
        child: Column(
          children: [
            Wrap(
              spacing: 6,
              children: [
                TextButton(
                  onPressed: _measuring
                      ? null
                      : () => _measure((m) async => m.openMs = await _open()),
                  child: const Text('열기'),
                ),
                TextButton(
                  onPressed: _measuring
                      ? null
                      : () => _measure((m) async {
                          await _open();
                          m.scroll = await measureScroll(
                            _scroll.verticalScroller,
                            m.refreshRate,
                          );
                        }),
                  child: const Text('스크롤'),
                ),
                TextButton(
                  onPressed: _measuring
                      ? null
                      : () => _measure((m) async {
                          await _open();
                          _goTo(4999);
                          m.type = await measureTyping(_document!);
                        }),
                  child: const Text('입력'),
                ),
                TextButton(
                  onPressed: _measuring
                      ? null
                      : () => _measure((m) async {
                          FocusManager.instance.primaryFocus?.unfocus();
                          await _replaceDocument(null);
                          m.rssEmpty = await medianRss();
                          await _open();
                          m.rss10k = await medianRss();
                        }),
                  child: const Text('메모리'),
                ),
              ],
            ),
            if (_measuring) const LinearProgressIndicator(),
            Wrap(
              spacing: 6,
              children: [
                TextButton(
                  onPressed: _measuring || doc == null
                      ? null
                      : () => _goTo(4999),
                  child: const Text('5,000번째 줄'),
                ),
                TextButton(
                  onPressed: _measuring || doc == null ? null : _goToLiteral,
                  child: const Text('빈 문자열'),
                ),
                FilterChip(
                  label: const Text('조합 밑줄'),
                  selected: _underline,
                  onSelected: _measuring
                      ? null
                      : (value) => setState(() => _underline = value),
                ),
              ],
            ),
            Expanded(
              child: doc == null
                  ? const SizedBox.expand()
                  : CodeEditor(
                      key: ObjectKey(doc),
                      controller: doc,
                      scrollController: _scroll,
                      toolbarController: kIsAndroid || kIsIOS ? _toolbar : null,
                      spanBuilder: _span,
                      wordWrap: false,
                      indicatorBuilder:
                          (
                            context,
                            editingController,
                            chunkController,
                            notifier,
                          ) => DefaultCodeLineNumber(
                            controller: editingController,
                            notifier: notifier,
                          ),
                    ),
            ),
            ExpansionTile(
              title: const Text('측정 JSON'),
              trailing: IconButton(
                tooltip: '복사',
                onPressed: () => Clipboard.setData(
                  ClipboardData(text: _measurements!.toJson()),
                ),
                icon: const Icon(Icons.copy),
              ),
              children: [
                SizedBox(
                  height: 120,
                  child: SingleChildScrollView(
                    child: SelectableText(_measurements!.toJson()),
                  ),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
