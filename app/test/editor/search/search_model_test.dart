import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/search/search_model.dart';
import 'package:krill_app/model/protocol.dart';

void main() {
  testWidgets('typing_debounced_300ms_and_previous_search_cancelled', (
    tester,
  ) async {
      final events = StreamController<JsonObject>.broadcast();
    var id = 0;
    final calls = <(String, JsonObject)>[];
    final model = SearchModel(
      root: '/p',
      newKey: nextEditKey,
      events: events.stream,
      call: (method, params) async {
        calls.add((method, params));
        return method == 'search.text' ? {'id': ++id} : {};
      },
    );
    model.update(const SearchQuery('a'));
    await tester.pump(const Duration(milliseconds: 150));
    model.update(const SearchQuery('ab', word: true));
    await tester.pump(const Duration(milliseconds: 299));
    expect(calls, isEmpty);
    await tester.pump(const Duration(milliseconds: 1));
    expect(calls.single.$2['query'], 'ab');
    expect(calls.single.$2['word'], isTrue);
    model.update(const SearchQuery('abc'));
    await tester.pump(const Duration(milliseconds: 300));
    expect(calls.map((entry) => entry.$1), [
      'search.text',
      'search.cancel',
      'search.text',
    ]);
    expect(calls[1].$2, {'id': 1});
    model.dispose();
      unawaited(events.close());
  });

  testWidgets('early_hits_and_event_tag_use_end_character_and_group_by_file', (
    tester,
  ) async {
      final events = StreamController<JsonObject>.broadcast();
    final start = Completer<JsonObject>();
    final model = SearchModel(
      root: '/p',
      newKey: nextEditKey,
      events: events.stream,
      call: (_, _) => start.future,
    );
    model.update(const SearchQuery('😀'));
    await tester.pump(const Duration(milliseconds: 300));
    JsonObject event(String type, int id, String path) => {
      'type': type,
      'id': id,
      'done': false,
      'truncated': false,
      'hits': [
        {
          'path': path,
          'line': 0,
          'character': 1,
          'end_character': 3,
          'preview': 'a😀',
        },
      ],
    };
    events.add(event('search_hit', 5, '/p/ignored1'));
    events.add(event('search_hits', 4, '/p/ignored2'));
    events.add(event('search_hits', 5, '/p/b'));
    events.add(event('search_hits', 5, '/p/a'));
    await tester.pump();
    start.complete({'id': 5});
    await tester.pump();
    expect(model.byFile.keys, ['/p/b', '/p/a']);
    expect(model.byFile['/p/b']!.single.endCharacter, 3);
    events.add({
      'type': 'search_hits',
      'id': 5,
      'done': true,
      'truncated': true,
      'hits': [],
    });
    await tester.pump();
    expect(model.truncated, isTrue);
    expect(model.running, isFalse);
    model.dispose();
      unawaited(events.close());
  });
}
