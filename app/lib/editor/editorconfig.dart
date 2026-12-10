class EditorConfig {
  const EditorConfig({this.useTabs = false, this.indentSize = 4});
  final bool useTabs;
  final int indentSize;
}

Future<EditorConfig> resolveEditorConfig(
  String path,
  Future<String?> Function(String path) read,
) async {
  final file = path.replaceAll('\\', '/');
  var slash = file.lastIndexOf('/');
  final settings = <String, String>{};
  while (slash >= 0) {
    final directory = file.substring(0, slash + 1);
    final content = await read('$directory.editorconfig');
    if (content != null) {
      final relative = file.substring(slash + 1);
      final here = <String, String>{};
      var matches = false;
      var inHeader = true;
      var root = false;
      for (final raw in content.split('\n')) {
        final line = raw.trim();
        if (line.startsWith('[') && line.endsWith(']')) {
          matches = _matches(line.substring(1, line.length - 1), relative);
          inHeader = false;
        } else if (!line.startsWith('#') && !line.startsWith(';')) {
          final equals = line.indexOf('=');
          if (equals < 0) continue;
          final key = line.substring(0, equals).trim().toLowerCase();
          final value = line.substring(equals + 1).trim().toLowerCase();
          if (inHeader && key == 'root') root = value == 'true';
          if (matches) here[key] = value;
        }
      }
      for (final entry in here.entries) {
        settings.putIfAbsent(entry.key, () => entry.value);
      }
      if (root) break;
    }
    if (slash == 0 || (slash == 2 && file[1] == ':')) break;
    slash = file.lastIndexOf('/', slash - 1);
  }
  final indent = int.tryParse(settings['indent_size'] ?? '');
  final width = int.tryParse(settings['tab_width'] ?? '');
  return EditorConfig(
    useTabs: switch (settings['indent_style']) {
      'tab' => true,
      'space' => false,
      _ => file.endsWith('.go'),
    },
    indentSize: (indent ?? width ?? 4).clamp(1, 32),
  );
}

bool _matches(String glob, String relative) {
  final path = glob.contains('/') ? relative : relative.split('/').last;
  final expression = StringBuffer('^');
  for (var i = 0; i < glob.length; i++) {
    final character = glob[i];
    final braceEnd = character == '{' ? glob.indexOf('}', i + 1) : -1;
    if (character == '*' && glob.startsWith('**/', i)) {
      expression.write('(?:.*/)?');
      i += 2;
    } else if (character == '*') {
      expression.write('[^/]*');
    } else if (braceEnd > i) {
      expression.write(
        '(?:${glob.substring(i + 1, braceEnd).split(',').map(RegExp.escape).join('|')})',
      );
      i = braceEnd;
    } else if (character != '/' || i != 0) {
      expression.write(RegExp.escape(character));
    }
  }
  expression.write(r'$');
  return RegExp(expression.toString()).hasMatch(path);
}
