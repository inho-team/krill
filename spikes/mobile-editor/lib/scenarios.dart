import 'dart:async';
import 'dart:convert';
import 'dart:developer';
import 'dart:io';
import 'dart:ui';

import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';
import 'package:re_editor/re_editor.dart';

double _p95(List<double> values) {
  final sorted = values.toList()..sort();
  return sorted[(sorted.length * .95).ceil() - 1];
}

double _ms(Duration duration) => duration.inMicroseconds / 1000;

class Measurements {
  Measurements(this.refreshRate);

  final double refreshRate;
  double? openMs;
  Map<String, num?>? scroll;
  Map<String, num?>? type;
  int? rssEmpty;
  int? rss10k;

  String toJson() => const JsonEncoder.withIndent('  ').convert({
    'open_ms': openMs,
    'scroll':
        scroll ??
        {'build_p95': null, 'raster_p95': null, 'over_budget_ratio': null},
    'type': type ?? {'p95': null},
    'rss_empty': rssEmpty,
    'rss_10k': rss10k,
    'refresh_rate': refreshRate,
  });
}

Future<void> _nextFrame(VoidCallback change) async {
  final scheduler = SchedulerBinding.instance;
  final done = Completer<void>();
  scheduler.scheduleFrameCallback((_) {
    change();
    scheduler.addPostFrameCallback((_) => done.complete());
  });
  await done.future;
}

Future<Map<String, num?>> measureScroll(
  ScrollController scroller,
  double refreshRate,
) async {
  final scheduler = SchedulerBinding.instance;
  final frames = <FrameTiming>[];
  final watch = Stopwatch()..start();
  final started = Timeline.now;
  var direction = 1;
  var ended = started;
  void collect(List<FrameTiming> batch) => frames.addAll(batch);
  scheduler.addTimingsCallback(collect);
  try {
    while (watch.elapsed < const Duration(seconds: 5)) {
      await _nextFrame(() {
        final position = scroller.position;
        final next = position.pixels + direction * 40;
        if (next >= position.maxScrollExtent) direction = -1;
        if (next <= position.minScrollExtent) direction = 1;
        scroller.jumpTo(
          next.clamp(position.minScrollExtent, position.maxScrollExtent),
        );
      });
    }
    ended = Timeline.now;
    // Profile builds batch timing reports, including the last scroll frames.
    await Future<void>.delayed(const Duration(milliseconds: 1100));
  } finally {
    scheduler.removeTimingsCallback(collect);
  }

  final samples = frames.where((frame) {
    final vsync = frame.timestampInMicroseconds(FramePhase.vsyncStart);
    return vsync >= started && vsync <= ended;
  }).toList();
  final budget = 1000 / refreshRate;
  return {
    'build_p95': samples.isEmpty
        ? null
        : _p95(samples.map((f) => _ms(f.buildDuration)).toList()),
    'raster_p95': samples.isEmpty
        ? null
        : _p95(samples.map((f) => _ms(f.rasterDuration)).toList()),
    'over_budget_ratio': samples.isEmpty
        ? null
        : samples.where((f) => _ms(f.totalSpan) > budget * 2).length /
              samples.length,
    'frames': samples.length,
  };
}

Future<Map<String, num?>> measureTyping(
  CodeLineEditingController controller,
) async {
  final samples = <double>[];
  for (var index = 0; index < 200; index++) {
    final watch = Stopwatch();
    await _nextFrame(() {
      watch.start();
      controller.replaceSelection('x');
    });
    samples.add(_ms(watch.elapsed));
  }
  return {'p95': _p95(samples), 'samples': samples.length};
}

Future<int> medianRss() async {
  final samples = <int>[];
  for (var index = 0; index < 3; index++) {
    await Future<void>.delayed(const Duration(milliseconds: 1500));
    samples.add(ProcessInfo.currentRss);
  }
  samples.sort();
  return samples[1];
}
