import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/blame_column.dart';
import 'package:krill_app/editor/protocol.dart';

void main() {
  test('blame_line_and_time_parsed_from_contract_json', () {
    final first = BlameLine.fromJson({
      'line': 0,
      'commit': 'abc',
      'author': 'Someone',
      'time': '2026-12-01T09:00:00+09:00',
      'summary': 'Initial',
    });
    expect(first.line, 0);
    expect(first.time, DateTime.utc(2026, 12, 1));
    final second = BlameLine.fromJson({...first.toJson(), 'line': 1});
    expect(groupBlameLines([first, second]).keys, [0]);
  });
}
