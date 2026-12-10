final _placeholder = RegExp(
  r'\\([$}\\])|\$(\d+|[A-Za-z_]\w*|\{(?:\\.|[^\\}])*\})',
);
final _tabstop = RegExp(r'^(\d+)(?:(:)([\s\S]*)|\|([\s\S]*)\|)?$');
final _escaped = RegExp(r'\\([$}\\,|])');

({String text, int caret}) expandSnippet(String snippet) {
  final result = StringBuffer();
  int? first, last;
  var position = 0;
  for (final match in _placeholder.allMatches(snippet)) {
    result.write(snippet.substring(position, match.start));
    position = match.end;
    if (match[1] case final escaped?) {
      result.write(escaped);
      continue;
    }
    final value = match[2]!;
    final body = value.startsWith('{')
        ? value.substring(1, value.length - 1)
        : value;
    final stop = _tabstop.firstMatch(body);
    if (stop == null) continue;
    if (stop[1] == '1') first ??= result.length;
    if (stop[1] == '0') last ??= result.length;
    final options = stop[4];
    final replacement = options == null
        ? (stop[3] ?? '')
        : _firstChoice(options);
    result.write(replacement.replaceAllMapped(_escaped, (match) => match[1]!));
  }
  result.write(snippet.substring(position));
  return (text: result.toString(), caret: first ?? last ?? result.length);
}

String _firstChoice(String options) {
  var escaped = false;
  for (var i = 0; i < options.length; i++) {
    if (!escaped && options[i] == ',') return options.substring(0, i);
    escaped = !escaped && options[i] == r'\';
  }
  return options;
}
