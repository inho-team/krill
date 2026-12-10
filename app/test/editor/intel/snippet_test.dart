import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/intel/snippet.dart';

void main() {
  test('snippet_placeholders_and_caret', () {
    expect(expandSnippet(r'foo(${1:a}, $2)$0'), (text: 'foo(a, )', caret: 4));
  });

  test('snippet_choice_and_escapes', () {
    expect(expandSnippet(r'${1|x,y|}\$'), (text: r'x$', caret: 0));
  });
}
