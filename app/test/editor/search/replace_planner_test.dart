import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/editor/search/replace_planner.dart';
import 'package:krill_app/editor/search/search_model.dart';

import '../fakes.dart';

class _Bridge extends FakeIntelBridge {
  (String, bool, String, String)? expansion;
  bool noMatch = false;
  @override
  String expandReplacement({
    required String pattern,
    required bool caseSensitive,
    required String matched,
    required String replacement,
  }) {
    expansion = (pattern, caseSensitive, matched, replacement);
    if (noMatch) throw const fx.IntelBridgeError('search', 'no_match', '');
    return 'xId';
  }
}

void main() {
  test('file_changed_since_search_is_excluded', () async {
    final result = await planReplace(
      q: const SearchQuery('abc'),
      replacement: 'replaced',
      hits: const {
        '/p/stale': [SearchHit('/p/stale', 0, 0, 3, 'abc original')],
        '/p/valid': [SearchHit('/p/valid', 0, 1, 4, 'xabc')],
      },
      bridge: _Bridge(),
      read: (path) async => (
        text: path.endsWith('stale') ? 'abc updated' : 'xabc',
        hash: 'saved',
      ),
      openDoc: (_) => null,
    );
    expect(result.skipped, [
      (path: '/p/stale', reason: 'changed_since_search'),
    ]);
    final step = result.steps.single as fx.EditStep_Text;
    expect(
      (step.path, step.base, step.changes.single.range!.start.character),
      ('/p/valid', const fx.Base.hash('saved'), 1),
    );
  });

  test(
    'regex_replacement_uses_expand_replacement_and_skips_no_match',
    () async {
      final bridge = _Bridge();
      final doc = FakeIntelDocument()
        ..text = 'x_id'
        ..version = 7;
      Future<ReplacePlan> plan() => planReplace(
        q: const SearchQuery(r'(\w+)_id', regex: true),
        replacement: r'${1}Id',
        hits: const {
          '/p/a.rs': [SearchHit('/p/a.rs', 0, 0, 4, 'x_id')],
        },
        bridge: bridge,
        read: (_) async => fail('Open buffer should be used'),
        openDoc: (_) => doc,
      );
      final result = await plan();
      final step = result.steps.single as fx.EditStep_Text;
      expect(step.base, const fx.Base.version(7));
      expect(step.changes.single.text, 'xId');
      expect(bridge.expansion, (r'(\w+)_id', false, 'x_id', r'${1}Id'));
      bridge.noMatch = true;
      expect((await plan()).skipped, [
        (path: '/p/a.rs', reason: 'cannot_replace'),
      ]);
    },
  );

  test('changes_sorted_descending_per_file', () async {
    final result = await planReplace(
      q: const SearchQuery('a'),
      replacement: 'y',
      hits: const {
        '/p/a': [
          SearchHit('/p/a', 0, 0, 1, 'a a'),
          SearchHit('/p/a', 0, 2, 3, 'a a'),
        ],
      },
      bridge: _Bridge(),
      read: (_) async => (text: 'a a', hash: 'base'),
      openDoc: (_) => null,
    );
    expect(
      (result.steps.single as fx.EditStep_Text).changes.map(
        (change) => change.range!.start.character,
      ),
      [2, 0],
    );
  });
}
