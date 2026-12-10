final _pathLink = RegExp(
  r'(?<path>[A-Za-z0-9_./~-]+):(?<line>\d+)(?::(?<col>\d+))?',
);

({String path, int line, int? column})? parsePathLink(
  String lineText,
  int column,
  String cwd,
) {
  for (final match in _pathLink.allMatches(lineText)) {
    if (column < match.start || column >= match.end) continue;
    final name = match.namedGroup('path')!;
    final target = int.tryParse(match.namedGroup('line')!);
    if (target == null || target < 1) return null;
    final col = int.tryParse(match.namedGroup('col') ?? '');
    return (
      path: name.startsWith('/') || name.startsWith('~')
          ? name
          : resolveEditorPath(cwd, name),
      line: target,
      column: col != null && col > 0 ? col : null,
    );
  }
  return null;
}

String resolveEditorPath(String directory, String relative) {
  final base = directory.replaceAll('\\', '/');
  final parts = <String>[];
  for (final segment in '$base/$relative'.split('/')) {
    if (segment.isEmpty || segment == '.') continue;
    if (segment == '..') {
      if (parts.isNotEmpty && !parts.last.endsWith(':')) parts.removeLast();
    } else {
      parts.add(segment);
    }
  }
  final root = base.startsWith('//') ? '//' : (base.startsWith('/') ? '/' : '');
  return '$root${parts.join('/')}';
}

String editorBasename(String path) =>
    path.replaceAll('\\', '/').split('/').last;
