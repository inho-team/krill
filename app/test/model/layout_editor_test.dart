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
      layout = splitPane(
        tab,
        List.filled(i - 2, 1),
        SplitDir.row,
        expectedTerm: i - 1,
        newTerm: i,
      )(layout);
    }
    expect(layout.spaces.single.tabs.single.root.depth, 8);
    expect(
      () => splitPane(
        tab,
        List.filled(7, 1),
        SplitDir.row,
        expectedTerm: 8,
        newTerm: 9,
      )(layout),
      throwsStateError,
    );
    layout = closePane(tab, List.filled(7, 1), expectedTerm: 8)(layout);
    expect(layout.spaces.single.tabs.single.root.depth, 7);
    expect(
      layout.spaces.single.tabs.single.root.panes.map((pane) => pane.term),
      [1, 2, 3, 4, 5, 6, 7],
    );
  });

  test('split_and_close_target_the_requested_empty_pane_by_path', () {
    final initial = addTab('first', id: 'tab')(const Layout(spaces: [_first]));
    final empty = splitPane(
      'tab',
      [],
      SplitDir.row,
      expectedTerm: null,
      originalRoot: initial.spaces.single.tabs.single.root,
    )(initial);
    final split = splitPane(
      'tab',
      [1],
      SplitDir.column,
      expectedTerm: null,
      originalRoot: empty.spaces.single.tabs.single.root,
      newTerm: 7,
    )(empty);
    expect(
      split.spaces.single.tabs.single.root.toJson(),
      const SplitNode(
        dir: SplitDir.row,
        a: PaneNode(null),
        b: SplitNode(dir: SplitDir.column, a: PaneNode(null), b: PaneNode(7)),
      ).toJson(),
    );
    final closed = closePane(
      'tab',
      [1, 0],
      expectedTerm: null,
      originalRoot: split.spaces.single.tabs.single.root,
    )(split);
    expect(
      closed.spaces.single.tabs.single.root.panes.map((pane) => pane.term),
      [null, 7],
    );
  });
}

const _first = Space(id: 'first', path: '/first', name: 'First');
const _second = Space(id: 'second', path: '/second', name: 'Second');
