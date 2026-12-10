import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/scheduler.dart';
import 'package:re_editor/re_editor.dart';

import 'desktop/editor_tabs.dart';

class EditorMeasurement {
  EditorMeasurement(this.tabs, this.spaceId);

  final EditorTabs tabs;
  final String spaceId;
  static const _definition = String.fromEnvironment('KRILL_MEASURE_OPEN');
  // The caret stops after 5 s. Give Flutter another 1.5 s to release back buffers.
  static const _diffIdleSettle = Duration(milliseconds: 6500);

  static bool get enabled => !kReleaseMode && _definition.isNotEmpty;

  Future<void> run() async {
    if (!enabled) return;
    final target = _definition == 'env'
        ? Platform.environment['KRILL_MEASURE_OPEN'] ?? ''
        : _definition;
    if (target.isEmpty) return;
    final separator = target.indexOf(':');
    if (separator < 0) return;
    final mode = target.substring(0, separator);
    final path = target.substring(separator + 1);
    final watch = Stopwatch()..start();
    final kind = mode == 'file' ? FileTab(path) : DiffTab(path);
    await tabs.open(spaceId, kind);
    final tab = tabs.activeTab(spaceId);
    if (tab?.doc == null) return;
    final leaf = tab!.root as EditorLeaf;
    final editor = await _editorReady(leaf);
    final firstFrame = watch.elapsedMicroseconds / 1000;
    if (mode == 'file') {
      await _scroll(editor, firstFrame, !tab.doc!.readOnly);
    } else {
      final cache = tab.doc!.spanCache;
      if (cache != null) {
        await _until(() => (cache.line(0) ?? []).isNotEmpty);
      }
      await Future<void>.delayed(_diffIdleSettle);
      if (mode == 'closed' && !await tabs.close(spaceId, tab.id)) {
        throw StateError('Could not close the editor measurement tab');
      }
      _print({'phase': mode == 'closed' ? 'closed' : 'diff10k'});
    }
  }

  Future<CodeEditorState> _editorReady(EditorLeaf leaf) async {
    await _until(() => leaf.editorKey.currentState?.visibleLines != null);
    return leaf.editorKey.currentState!;
  }

  Future<void> _until(bool Function() ready) async {
    final watch = Stopwatch()..start();
    while (!ready() && watch.elapsed < const Duration(seconds: 15)) {
      await Future<void>.delayed(const Duration(milliseconds: 25));
    }
    if (!ready()) throw StateError('Editor measurement did not become ready');
  }

  Future<void> _scroll(
    CodeEditorState editor,
    double firstFrame,
    bool editable,
  ) async {
    final samples = <FrameTiming>[];
    final scheduler = SchedulerBinding.instance;
    final scroll = editor.verticalScroller;
    final done = Completer<void>();
    final ticker = Ticker((elapsed) {
      if (elapsed >= const Duration(seconds: 2) || !scroll.hasClients) {
        if (!done.isCompleted) done.complete();
        return;
      }
      scroll.jumpTo(
        (scroll.offset + 40).clamp(0.0, scroll.position.maxScrollExtent),
      );
    });
    scheduler.addTimingsCallback(samples.addAll);
    ticker.start();
    await done.future;
    ticker.dispose();
    await Future<void>.delayed(const Duration(milliseconds: 1200));
    scheduler.removeTimingsCallback(samples.addAll);
    if (samples.isEmpty) throw StateError('No editor frame timings');
    _print({
      'phase': 'frames',
      'first_frame_ms': firstFrame,
      'build_p95_ms': _p95(samples.map((sample) => sample.buildDuration)),
      'raster_p95_ms': _p95(samples.map((sample) => sample.rasterDuration)),
      'editable': editable,
    });
  }

  double _p95(Iterable<Duration> timings) {
    final sorted = timings.map((sample) => sample.inMicroseconds).toList()
      ..sort();
    return sorted[(sorted.length * .95).ceil() - 1] / 1000;
  }

  void _print(Map<String, Object> json) =>
      debugPrint('KRILL_EDITOR_MEASURE ${jsonEncode(json)}');
}
