// ignore_for_file: deprecated_member_use
import 'dart:async';
import 'dart:convert';
import 'dart:developer' as developer;
import 'dart:io';
import 'dart:isolate';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:flutter/gestures.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/services.dart';
import 'package:re_editor/re_editor.dart';
import 'package:re_highlight/languages/rust.dart';
import 'package:re_highlight/re_highlight.dart';
import 'package:re_highlight/styles/atom-one-dark.dart';

import 'src/blocks.dart';
import 'src/decorations.dart';
import 'src/diff.dart';
import 'src/ime.dart';

const background = Color(0xff17191d);
const window = MethodChannel('krill_editor_spike/window');

void main(List<String> args) {
  WidgetsFlutterBinding.ensureInitialized();
  final options = Options(args);
  runApp(SpikeApp(options));
}

class Options {
  Options(List<String> args)
      : flags = {
          for (final arg in args.where((a) => a.startsWith('--') && a.contains('=')))
            arg.substring(2, arg.indexOf('=')): arg.substring(arg.indexOf('=') + 1),
        };
  final Map<String, String> flags;
  String get scenario => flags['scenario'] ?? 'ui';
  String? get file => flags['file'];
  String? get automation => flags['automation'];
}

final captureKey = GlobalKey();

/// Toggles the spike's composing underline for the raw-vs-fixed capture.
bool composingUnderline = true;

class SpikeApp extends StatelessWidget {
  const SpikeApp(this.options, {super.key});
  final Options options;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: ThemeData.dark().copyWith(scaffoldBackgroundColor: background),
      builder: (context, child) => RepaintBoundary(key: captureKey, child: child),
      home: Spike(options),
    );
  }
}

class Spike extends StatefulWidget {
  const Spike(this.options, {super.key});
  final Options options;

  @override
  State<Spike> createState() => _SpikeState();
}

/// One editor with its controllers and the app-owned side models.
class Pane {
  Pane(String text, {this.lineLabel}) {
    controller = CodeLineEditingController(
      codeLines: CodeLines.fromText(text),
      spanBuilder: decorationSpanBuilder(
        diagnostics: () => diagnostics,
        controller: () => controller,
        observe: (index, span) => onSpan?.call(index, span),
        showComposing: () => composingUnderline,
      ),
    );
  }

  late final CodeLineEditingController controller;
  final scroll = CodeScrollController();
  final gutter = GutterModel();
  final backgrounds = LineBackgrounds();
  final tap = ParagraphTap();
  final focusNode = FocusNode();
  final String Function(int)? lineLabel;
  List<Diagnostic> diagnostics = const [];
  void Function(int index, TextSpan span)? onSpan;
}

class _SpikeState extends State<Spike> {
  final List<Pane> panes = [];
  Timer? poll;
  bool busy = false;
  final hoverKey = GlobalKey();
  HoverInfo? lastHover;
  bool completion = false;
  final control = CapturingInputControl();
  late final ime = MacImeSimulator(control);
  final Stopwatch clock = Stopwatch()..start();
  int? highlightAtMs;
  int openStartMicros = 0;

  String get scenario => widget.options.scenario;

  @override
  void initState() {
    super.initState();
    if (widget.options.automation != null) {
      poll = Timer.periodic(const Duration(milliseconds: 40), (_) => command());
    }
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      emit('window', {'pid': pid, 'scenario': scenario});
      if (scenario != 'empty') await open();
    });
  }

  void emit(String event, [Map<String, Object?> fields = const {}]) {
    final root = widget.options.automation;
    final line = jsonEncode({'event': event, 't': clock.elapsedMilliseconds, ...fields});
    if (root == null) {
      debugPrint(line);
      return;
    }
    File('$root/events.jsonl').writeAsStringSync('$line\n', mode: FileMode.append);
  }

  String fixtureText() {
    final path = widget.options.file;
    if (path != null) return File(path).readAsStringSync();
    return 'fn main() {\n    let greeting = "hello";\n    println!("{greeting}");\n}\n';
  }

  Future<void> open() async {
    // The custom control replaces the platform one, so only automated runs
    // install it; a manual `run ime` keeps the real macOS input method.
    if (scenario == 'ime' && widget.options.automation != null) {
      TextInput.setInputControl(control);
    }
    final timings = <FrameTiming>[];
    void collect(List<FrameTiming> f) => timings.addAll(f);
    SchedulerBinding.instance.addTimingsCallback(collect);
    openStartMicros = developer.Timeline.now;
    final open = Stopwatch()..start();
    final text = fixtureText();
    final readMs = open.elapsedMicroseconds / 1000;
    void watchHighlight(Pane pane) {
      pane.onSpan = (index, span) {
        if (highlightAtMs == null && (span.children?.isNotEmpty ?? false)) {
          highlightAtMs = open.elapsedMilliseconds;
        }
      };
    }

    if (scenario == 'diff') {
      final diff = AlignedDiff.synthetic(text);
      final left = Pane(diff.left.join('\n'),
          lineLabel: (i) => i < diff.leftNumbers.length ? '${diff.leftNumbers[i] ?? ''}' : '');
      final right = Pane(diff.right.join('\n'),
          lineLabel: (i) => i < diff.rightNumbers.length ? '${diff.rightNumbers[i] ?? ''}' : '');
      for (var i = 0; i < diff.left.length; i++) {
        final l = AlignedDiff.colorFor(diff.leftKinds[i]);
        final r = AlignedDiff.colorFor(diff.rightKinds[i]);
        if (l != null) left.backgrounds.colors[i] = l;
        if (r != null) right.backgrounds.colors[i] = r;
      }
      ScrollSync(left.scroll, right.scroll);
      panes.addAll([left, right]);
    } else {
      final pane = Pane(text);
      if (scenario == 'ui') decorateUi(pane);
      panes.add(pane);
    }
    watchHighlight(panes.first);
    final modelMs = open.elapsedMicroseconds / 1000;
    setState(() {});
    await SchedulerBinding.instance.endOfFrame;
    final uiMs = open.elapsedMicroseconds / 1000;
    if (uiTop > 0) {
      final first = panes.first.tap.paragraphs.firstOrNull;
      panes.first.scroll.verticalScroller.jumpTo(uiTop * (first?.height ?? 18.2));
      await SchedulerBinding.instance.endOfFrame;
    }
    await waitFor(() => highlightAtMs != null, const Duration(seconds: 20));
    await Future<void>.delayed(const Duration(milliseconds: 300));
    SchedulerBinding.instance.removeTimingsCallback(collect);
    final first = timings.where(
        (t) => t.timestampInMicroseconds(ui.FramePhase.buildStart) >= openStartMicros).firstOrNull;
    emit('opened', {
      'lines': panes.first.controller.lineCount,
      'chars': text.length,
      'read_ms': readMs,
      'model_ms': modelMs,
      'first_frame_ui_ms': uiMs,
      'first_frame_raster_end_ms': first == null
          ? null
          : (first.timestampInMicroseconds(ui.FramePhase.rasterFinish) - openStartMicros) / 1000,
      'first_frame_build_ms': first?.buildDuration.inMicroseconds == null
          ? null
          : first!.buildDuration.inMicroseconds / 1000,
      'first_frame_raster_ms': first?.rasterDuration.inMicroseconds == null
          ? null
          : first!.rasterDuration.inMicroseconds / 1000,
      'highlight_visible_ms': highlightAtMs,
      'occlusion_visible': await window.invokeMethod<bool>('visible'),
    });
  }

  /// First shown line in the `ui` scenario: a little above the first `fn`.
  int uiTop = 0;

  void decorateUi(Pane pane) {
    final lines = pane.controller.codeLines;
    final diagnostics = <Diagnostic>[];
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].text.trimLeft().startsWith('fn ')) {
        uiTop = math.max(0, i - 2);
        break;
      }
    }
    // An arbitrary mid-token range, to show ranges are not tied to tokens.
    final probe = lines[uiTop + 3].text;
    if (probe.length > 12) {
      diagnostics.add(Diagnostic(uiTop + 3, 6, math.min(probe.length, 19), Severity.info,
          'arbitrary range'));
    }
    for (var i = uiTop; i < lines.length && diagnostics.length < 6; i++) {
      final text = lines[i].text;
      final unwrap = text.indexOf('.unwrap()');
      if (unwrap >= 0) {
        diagnostics.add(Diagnostic(i, unwrap + 1, unwrap + 9, Severity.warning,
            'used `unwrap()` on a `Result` value'));
      }
      final let = text.indexOf('let ');
      if (let >= 0 && diagnostics.length < 3) {
        final end = text.indexOf(' ', let + 4);
        diagnostics.add(Diagnostic(i, let + 4, end < 0 ? text.length : end, Severity.error,
            'cannot find value in this scope'));
      }
    }
    pane.diagnostics = diagnostics;
    for (var i = uiTop; i < uiTop + 60; i++) {
      if (i % 9 == 3) pane.gutter.git[i] = GitMark.modified;
      if (i % 13 == 5) pane.gutter.git[i] = GitMark.added;
      if (i % 17 == 8) pane.gutter.git[i] = GitMark.deleted;
    }
    pane.gutter.breakpoints.addAll([uiTop + 6, uiTop + 15]);
    completion = true;
  }

  Future<void> waitFor(bool Function() test, Duration timeout) async {
    final deadline = DateTime.now().add(timeout);
    while (!test() && DateTime.now().isBefore(deadline)) {
      await Future<void>.delayed(const Duration(milliseconds: 10));
    }
  }

  Future<void> command() async {
    if (busy) return;
    final file = File('${widget.options.automation}/command.json');
    if (!file.existsSync()) return;
    busy = true;
    try {
      final value = jsonDecode(file.readAsStringSync()) as Map<String, dynamic>;
      file.deleteSync();
      switch (value['name']) {
        case 'scroll':
          emit('scroll', await scrollBench());
        case 'type':
          emit('type', await typingBench());
        case 'highlightCost':
          emit('highlightCost', await highlightCost());
        case 'sync':
          emit('sync', await syncCheck());
        case 'complete':
          emit('complete', await completeAt(value['where'] as String));
        case 'hover':
          emit('hover', await hoverAt());
        case 'gutterTap':
          emit('gutterTap', await gutterTap());
        case 'ime':
          emit('ime', await imeScript(value['dir'] as String));
        case 'capture':
          await capture(value['file'] as String, (value['ratio'] as num?)?.toDouble() ?? 1);
          emit('capture', {'file': value['file']});
        case 'close':
          emit('closing');
          exit(0);
        default:
          throw ArgumentError('unknown command ${value['name']}');
      }
    } catch (error, stack) {
      emit('commandError', {'message': '$error', 'stack': '$stack'});
    } finally {
      busy = false;
    }
  }

  Future<void> capture(String path, double ratio) async {
    await SchedulerBinding.instance.endOfFrame;
    final boundary = captureKey.currentContext!.findRenderObject() as RenderRepaintBoundary;
    final image = await boundary.toImage(pixelRatio: ratio);
    final png = await image.toByteData(format: ui.ImageByteFormat.png);
    image.dispose();
    await File(path).writeAsBytes(png!.buffer.asUint8List());
  }

  static Map<String, Object?> distribution(List<double> values, double budget) {
    if (values.isEmpty) return {'samples': 0};
    final sorted = [...values]..sort();
    double pct(double p) => sorted[math.max(0, (sorted.length * p).ceil() - 1)];
    return {
      'samples': sorted.length,
      'p50': double.parse(pct(.5).toStringAsFixed(2)),
      'p95': double.parse(pct(.95).toStringAsFixed(2)),
      'max': double.parse(sorted.last.toStringAsFixed(2)),
      'over_budget': sorted.where((v) => v > budget).length,
    };
  }

  Map<String, Object?> frameStats(List<FrameTiming> timings) => {
        'build': distribution(
            timings.map((t) => t.buildDuration.inMicroseconds / 1000).toList(), 1000 / 60),
        'raster': distribution(
            timings.map((t) => t.rasterDuration.inMicroseconds / 1000).toList(), 1000 / 60),
        'total': distribution(
            timings.map((t) => t.totalSpan.inMicroseconds / 1000).toList(), 1000 / 60),
      };

  Future<Map<String, Object?>> scrollBench() async {
    final controller = panes.first.scroll.verticalScroller;
    final timings = <FrameTiming>[];
    void collect(List<FrameTiming> f) => timings.addAll(f);
    SchedulerBinding.instance.addTimingsCallback(collect);
    final intervals = <double>[];
    final done = Completer<void>();
    final clock = Stopwatch()..start();
    Duration? previous;
    var direction = 1.0;
    var frames = 0;
    void step(Duration timestamp) {
      if (previous != null) intervals.add((timestamp - previous!).inMicroseconds / 1000);
      previous = timestamp;
      if (clock.elapsedMilliseconds >= 2000) {
        done.complete();
        return;
      }
      final max = controller.position.maxScrollExtent;
      var next = controller.offset + 40 * direction;
      if (next >= max || next <= 0) {
        direction = -direction;
        next = next.clamp(0, max);
      }
      controller.jumpTo(next);
      frames++;
      SchedulerBinding.instance.scheduleFrameCallback(step);
    }

    SchedulerBinding.instance.scheduleFrameCallback(step);
    SchedulerBinding.instance.scheduleFrame();
    await done.future;
    await Future<void>.delayed(const Duration(milliseconds: 300));
    SchedulerBinding.instance.removeTimingsCallback(collect);
    return {
      'frames_driven': frames,
      'end_offset': controller.offset,
      'intervals': distribution(intervals, 1000 / 60),
      ...frameStats(timings),
      if (panes.length == 2)
        'right_offset_delta': (panes[1].scroll.verticalScroller.offset - controller.offset).abs(),
    };
  }

  Future<Map<String, Object?>> typingBench() async {
    final pane = panes.first;
    final c = pane.controller;
    final line = math.min(5000, c.lineCount ~/ 2);
    final offset = c.codeLines[line].length ~/ 2;
    c.selection = CodeLineSelection.collapsed(index: line, offset: offset);
    c.makeCursorCenterIfInvisible();
    await Future<void>.delayed(const Duration(milliseconds: 1500));
    // Count span-builder passes on the edited line while idle, to separate
    // highlight arrivals from unrelated relayouts.
    var passes = 0;
    pane.onSpan = (index, span) {
      if (index == line) passes++;
    };
    await Future<void>.delayed(const Duration(seconds: 1));
    final idlePasses = passes;
    final timings = <FrameTiming>[];
    void collect(List<FrameTiming> f) => timings.addAll(f);
    SchedulerBinding.instance.addTimingsCallback(collect);
    const sample = 'let total = value.min(42); ';
    final latencies = <double>[];
    for (var i = 0; i < 200; i++) {
      final sw = Stopwatch()..start();
      c.replaceSelection(sample[i % sample.length]);
      await SchedulerBinding.instance.endOfFrame;
      latencies.add(sw.elapsedMicroseconds / 1000);
    }
    final typedAt = DateTime.now();
    final arrivals = <int>[];
    passes = 0;
    pane.onSpan = (index, span) {
      if (index == line) {
        passes++;
        arrivals.add(DateTime.now().difference(typedAt).inMilliseconds);
      }
    };
    var lastCount = -1;
    var quietSince = DateTime.now();
    final deadline = typedAt.add(const Duration(seconds: 90));
    while (DateTime.now().isBefore(deadline)) {
      await Future<void>.delayed(const Duration(milliseconds: 100));
      if (passes != lastCount) {
        lastCount = passes;
        quietSince = DateTime.now();
      } else if (DateTime.now().difference(quietSince).inMilliseconds > 3000) {
        break;
      }
    }
    SchedulerBinding.instance.removeTimingsCallback(collect);
    pane.onSpan = null;
    return {
      'line': line,
      'chars': latencies.length,
      'insert_to_frame_ms': distribution(latencies, 1000 / 60),
      ...frameStats(timings),
      'idle_passes_per_s': idlePasses,
      'post_typing_passes': passes,
      'last_highlight_pass_ms': arrivals.isEmpty ? null : arrivals.last,
      'text_ok': c.codeLines[line].text.contains('let total = value.min(42);'),
    };
  }

  Future<Map<String, Object?>> highlightCost() async {
    final text = panes.first.controller.text;
    final result = await Isolate.run(() {
      final highlight = Highlight()..registerLanguage('rust', langRust);
      final runs = <double>[];
      for (var i = 0; i < 3; i++) {
        final sw = Stopwatch()..start();
        highlight.highlight(code: text, language: 'rust');
        runs.add(sw.elapsedMicroseconds / 1000);
      }
      return runs;
    });
    return {'full_document_highlight_ms': result};
  }

  Future<Map<String, Object?>> syncCheck() async {
    final left = panes[0], right = panes[1];
    final out = <String, Object?>{};
    for (final target in [12000.0, 60000.0, 150000.0]) {
      left.scroll.verticalScroller.jumpTo(
          target.clamp(0, left.scroll.verticalScroller.position.maxScrollExtent));
      await SchedulerBinding.instance.endOfFrame;
      await SchedulerBinding.instance.endOfFrame;
      out['$target'] = {
        'left_offset': left.scroll.verticalScroller.offset,
        'right_offset': right.scroll.verticalScroller.offset,
        'left_first_row': left.tap.paragraphs.firstOrNull?.index,
        'right_first_row': right.tap.paragraphs.firstOrNull?.index,
        'left_first_top': left.tap.paragraphs.firstOrNull?.top,
        'right_first_top': right.tap.paragraphs.firstOrNull?.top,
      };
    }
    left.scroll.verticalScroller.jumpTo(
        (335 * 18.2).clamp(0, left.scroll.verticalScroller.position.maxScrollExtent));
    await SchedulerBinding.instance.endOfFrame;
    return out;
  }

  /// Types "pr" through the simulated input method so re_editor's own
  /// autocomplete path fires, with the caret near the right or bottom edge.
  Future<Map<String, Object?>> completeAt(String where) async {
    final pane = panes.first;
    final c = pane.controller;
    pane.focusNode.requestFocus();
    TextInput.setInputControl(control);
    await SchedulerBinding.instance.endOfFrame;
    final paragraphs = pane.tap.paragraphs;
    final int line;
    if (where == 'right') {
      line = paragraphs[math.min(6, paragraphs.length - 1)].index;
    } else {
      line = paragraphs[paragraphs.length - 2].index;
    }
    final size = mounted ? (context.findRenderObject() as RenderBox).size : Size.zero;
    final charWidth = pane.tap.rectsFor(paragraphs.first.index, 0, 1).firstOrNull?.width ?? 7.8;
    final indent = where == 'right'
        ? ((size.width - kGutterWidth - 60) / charWidth).floor()
        : 8;
    c.runRevocableOp(() {
      c.selection = CodeLineSelection(
        baseIndex: line, baseOffset: 0, extentIndex: line, extentOffset: c.codeLines[line].length);
      c.replaceSelection(' ' * indent);
    });
    await SchedulerBinding.instance.endOfFrame;
    TextInput.setInputControl(control);
    pane.focusNode.unfocus();
    await SchedulerBinding.instance.endOfFrame;
    pane.focusNode.requestFocus();
    await waitFor(() => control.client != null, const Duration(seconds: 3));
    ime.insertText('p');
    await Future<void>.delayed(const Duration(milliseconds: 30));
    ime.insertText('r');
    await Future<void>.delayed(const Duration(milliseconds: 250));
    await SchedulerBinding.instance.endOfFrame;
    final caret = pane.tap.rectsFor(line, indent + 1, indent + 2).firstOrNull;
    return {
      'line': line,
      'caret_local': caret == null ? null : [caret.right + kGutterWidth, caret.bottom],
      'window': [size.width, size.height],
      'attached': control.client != null,
      'line_text_tail': c.codeLines[line].text.trimLeft(),
    };
  }

  Future<Map<String, Object?>> hoverAt() async {
    final pane = panes.first;
    final paragraphs = pane.tap.paragraphs;
    final c = pane.controller;
    for (final p in paragraphs.skip(3)) {
      final text = c.codeLines[p.index].text;
      final match = RegExp(r'fn ([a-z_][a-z0-9_]*)').firstMatch(text);
      if (match == null) continue;
      final start = match.start + 3 + 2; // inside the identifier
      final rects = pane.tap.rectsFor(p.index, start, start + 1);
      if (rects.isEmpty) continue;
      final box = hoverKey.currentContext!.findRenderObject() as RenderBox;
      final local = rects.first.center + const Offset(kGutterWidth, 0);
      final global = box.localToGlobal(local);
      GestureBinding.instance.handlePointerEvent(
          PointerAddedEvent(position: global, kind: PointerDeviceKind.mouse, device: 9));
      GestureBinding.instance.handlePointerEvent(
          PointerHoverEvent(position: global, kind: PointerDeviceKind.mouse, device: 9));
      await SchedulerBinding.instance.endOfFrame;
      await SchedulerBinding.instance.endOfFrame;
      final info = lastHover;
      return {
        'target_line': p.index,
        'target_word': match.group(1),
        'pointer_local': [local.dx, local.dy],
        'resolved_line': info?.position.index,
        'resolved_offset': info?.position.offset,
        'resolved_word': info?.word,
        'anchor_rect': info == null || info.rects.isEmpty
            ? null
            : [info.rects.first.left + kGutterWidth, info.rects.first.top,
               info.rects.first.width, info.rects.first.height],
      };
    }
    return {'error': 'no fn on screen'};
  }

  Future<Map<String, Object?>> gutterTap() async {
    final pane = panes.first;
    final p = pane.tap.paragraphs[4];
    final box = hoverKey.currentContext!.findRenderObject() as RenderBox;
    final global = box.localToGlobal(Offset(kNumberWidth + 6, p.top + p.height / 2));
    final before = pane.gutter.breakpoints.contains(p.index);
    GestureBinding.instance.handlePointerEvent(
        PointerDownEvent(position: global, kind: PointerDeviceKind.mouse, device: 9, pointer: 501));
    GestureBinding.instance.handlePointerEvent(
        PointerUpEvent(position: global, kind: PointerDeviceKind.mouse, device: 9, pointer: 501));
    await Future<void>.delayed(const Duration(milliseconds: 400));
    await SchedulerBinding.instance.endOfFrame;
    return {
      'line': p.index,
      'before': before,
      'after': pane.gutter.breakpoints.contains(p.index),
    };
  }

  /// Replays macOS 두벌식 NSTextInputClient calls and records the line text
  /// after each step. Captures the composing state twice: with re_editor's
  /// own rendering and with the spike's composing underline.
  Future<Map<String, Object?>> imeScript(String dir) async {
    final pane = panes.first;
    final c = pane.controller;
    final out = <String, Object?>{};
    final line = 1;
    c.selection = CodeLineSelection.collapsed(index: line, offset: c.codeLines[line].length);
    pane.focusNode.requestFocus();
    await waitFor(() => control.client != null, const Duration(seconds: 3));
    out['attached'] = control.client != null;
    String text() => c.codeLines[line].text;
    Map<String, Object?> state() => {
          'text': text(),
          'composing': [c.composing.start, c.composing.end],
          'is_composing': c.isComposing,
        };
    ime.insertText(' ');
    final steps = <Map<String, Object?>>[];
    for (final s in ['ㅎ', '하', '한']) {
      ime.setMarkedText(s);
      await SchedulerBinding.instance.endOfFrame;
      steps.add({'call': 'setMarkedText($s)', ...state()});
    }
    composingUnderline = false;
    c.forceRepaint();
    await capture('$dir/ime-composing-raw.png', 2);
    composingUnderline = true;
    c.forceRepaint();
    await capture('$dir/ime-composing-underline.png', 2);
    ime.insertText('한');
    await SchedulerBinding.instance.endOfFrame;
    steps.add({'call': 'insertText(한)', ...state()});
    ime.insertText(' ');
    for (final (key, call) in koreanSentenceScript()) {
      call(ime);
      await SchedulerBinding.instance.endOfFrame;
      steps.add({'key': key, ...state()});
    }
    for (final s in ['가', 'ㄱ', '']) {
      ime.setMarkedText(s);
      await SchedulerBinding.instance.endOfFrame;
      steps.add({'call': 'setMarkedText($s)', ...state()});
    }
    for (final ch in ['a', 'b', 'c']) {
      ime.insertText(ch);
      await SchedulerBinding.instance.endOfFrame;
    }
    steps.add({'call': 'insertText(a,b,c)', ...state()});
    await capture('$dir/ime-final.png', 1);
    out['steps'] = steps;
    out['final'] = text();
    out['deltas'] = ime.log.length;
    return out;
  }

  Widget editor(Pane pane, {bool readOnly = false}) {
    final style = CodeEditorStyle(
      fontSize: 13,
      fontFamily: 'Menlo',
      fontFamilyFallback: const ['Apple SD Gothic Neo'],
      fontHeight: 1.4,
      textColor: const Color(0xffd2d4d9),
      backgroundColor: Colors.transparent,
      cursorLineColor: const Color(0x10ffffff),
      selectionColor: const Color(0x553794ff),
      codeTheme: CodeHighlightTheme(
        languages: {'rust': CodeHighlightThemeMode(mode: langRust)},
        theme: atomOneDarkTheme,
      ),
    );
    Widget child = CodeEditor(
      controller: pane.controller,
      scrollController: pane.scroll,
      focusNode: pane.focusNode,
      style: style,
      wordWrap: false,
      readOnly: readOnly,
      autofocus: scenario == 'ime',
      indicatorBuilder: gutterBuilder(
        gutter: pane.gutter,
        tap: pane.tap,
        lineLabel: pane.lineLabel,
      ),
    );
    if (completion) {
      child = CodeAutocomplete(
        viewBuilder: (context, notifier, onSelected) => CompletionView(notifier, onSelected),
        promptsBuilder: DefaultCodeAutocompletePromptsBuilder(
          keywordPrompts: const [
            CodeKeywordPrompt(word: 'println!'),
            CodeKeywordPrompt(word: 'print!'),
            CodeKeywordPrompt(word: 'process_frame'),
            CodeKeywordPrompt(word: 'prompt_for_session'),
            CodeKeywordPrompt(word: 'protocol_version'),
            CodeKeywordPrompt(word: 'pretty_assertions'),
          ],
        ),
        child: child,
      );
    }
    return LineBackgroundLayer(
      tap: pane.tap,
      backgrounds: pane.backgrounds,
      color: background,
      child: child,
    );
  }

  @override
  Widget build(BuildContext context) {
    Widget body;
    if (panes.isEmpty) {
      body = const SizedBox.expand();
    } else if (panes.length == 2) {
      body = Row(children: [
        Expanded(child: editor(panes[0], readOnly: true)),
        const VerticalDivider(width: 1, color: Color(0xff30343c)),
        Expanded(child: editor(panes[1])),
      ]);
    } else {
      body = HoverLayer(
        key: hoverKey,
        tap: panes.first.tap,
        controller: panes.first.controller,
        onHover: (info) => lastHover = info,
        child: editor(panes.first),
      );
    }
    return Scaffold(body: body);
  }
}

class CompletionView extends StatelessWidget implements PreferredSizeWidget {
  const CompletionView(this.notifier, this.onSelected, {super.key});
  final ValueNotifier<CodeAutocompleteEditingValue> notifier;
  final ValueChanged<CodeAutocompleteResult> onSelected;

  @override
  Size get preferredSize => const Size(260, 6 * 26 + 8);

  @override
  Widget build(BuildContext context) {
    return Container(
      constraints: BoxConstraints.loose(preferredSize),
      decoration: BoxDecoration(
        color: const Color(0xff252830),
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: const Color(0xff3c4049)),
      ),
      child: ValueListenableBuilder<CodeAutocompleteEditingValue>(
        valueListenable: notifier,
        builder: (context, value, _) => ListView(
          padding: const EdgeInsets.symmetric(vertical: 4),
          shrinkWrap: true,
          children: [
            for (var i = 0; i < value.prompts.length; i++)
              Container(
                height: 26,
                padding: const EdgeInsets.symmetric(horizontal: 10),
                alignment: Alignment.centerLeft,
                color: i == value.index ? const Color(0xff04395e) : null,
                child: Text(
                  value.prompts[i].word,
                  style: const TextStyle(fontFamily: 'Menlo', fontSize: 13),
                ),
              ),
          ],
        ),
      ),
    );
  }
}
