import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/path_links.dart';

void main() {
  test('editor_path_join_preserves_network_share_root', () {
    expect(
      resolveEditorPath(r'\\server\share\repo', 'src/main.rs'),
      '//server/share/repo/src/main.rs',
    );
  });

  test('parses_path_line_col', () {
    expect(parsePathLink('error at src/main.rs:12:5 here', 15, '/repo'), (
      path: '/repo/src/main.rs',
      line: 12,
      column: 5,
    ));
  });
  test('relative_resolves_against_cwd', () {
    expect(parsePathLink('../main.rs:2:', 5, '/repo/sub'), (
      path: '/repo/main.rs',
      line: 2,
      column: null,
    ));
  });
  test('no_match_returns_null', () {
    expect(parsePathLink('read me', 1, '/repo'), isNull);
  });
}
