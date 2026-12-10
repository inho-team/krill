import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile_editor_spike/scenarios.dart';

void main() {
  debugDefaultTargetPlatformOverride = TargetPlatform.android;
  testWidgets('measure_json_has_all_keys', (tester) async {
    addTearDown(() => debugDefaultTargetPlatformOverride = null);
    final json = jsonDecode(Measurements(120).toJson()) as Map;
    expect(
      json.keys,
      containsAll([
        'open_ms',
        'scroll',
        'type',
        'rss_empty',
        'rss_10k',
        'refresh_rate',
      ]),
    );
    expect(
      (json['scroll'] as Map).keys,
      containsAll(['build_p95', 'raster_p95', 'over_budget_ratio']),
    );
    expect((json['type'] as Map).keys, contains('p95'));
  });
}
