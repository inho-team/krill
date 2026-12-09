import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/model/layout_editor.dart';
import 'package:krill_app/model/protocol.dart';

void main() {
  test('layout_edit_retries_once_on_stale_rev', () async {
    for (final failAgain in [false, true]) {
      final calls = <String>[];
      final editors = LayoutEditor(
        current: () => const Layout(rev: 3, spaces: [_first]),
        call: (method, params) async {
          calls.add(method);
          if (method == 'layout.get') {
            return const Layout(rev: 4, spaces: [_first, _second]).toJson();
          }
          if (params['expect_rev'] == 3 || failAgain) {
            throw const RpcFailure(-32009, 'stale_rev');
          }
          expect(params['expect_rev'], 4);
          return {'rev': 5, 'spaces': params['spaces']};
        },
      );
      final result = editors.apply(addSpace('/new', 'New'));
      if (failAgain) {
        await expectLater(result, throwsA(isA<LayoutConflict>()));
      } else {
        expect((await result).spaces.map((space) => space.name), [
          'First',
          'Second',
          'New',
        ]);
      }
      expect(calls, ['layout.set', 'layout.get', 'layout.set']);
    }
  });

  test('split_and_close_keep_tree_valid', () {
    final initial = addTab('first', term: 1)(const Layout(spaces: [_first]));
    final tab = initial.spaces.single.tabs.single.id;
    var layout = initial;
    for (var i = 2; i <= 8; i++) {
      layout = splitPane(tab, i - 1, SplitDir.row, newTerm: i)(layout);
    }
    expect(layout.spaces.single.tabs.single.root.depth, 8);
    expect(
      () => splitPane(tab, 8, SplitDir.row, newTerm: 9)(layout),
      throwsStateError,
    );
    layout = closePane(tab, 8)(layout);
    expect(layout.spaces.single.tabs.single.root.depth, 7);
    expect(
      layout.spaces.single.tabs.single.root.panes.map((pane) => pane.term),
      [1, 2, 3, 4, 5, 6, 7],
    );
  });
}

const _first = Space(id: 'first', path: '/first', name: 'First');
const _second = Space(id: 'second', path: '/second', name: 'Second');
