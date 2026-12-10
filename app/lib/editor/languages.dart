import 'package:re_editor/re_editor.dart';

import '../src/rust/api/editor.dart' as rust;

String? editorLanguage(String path) {
  try {
    return rust.langOf(path: path);
  } on StateError {
    return null;
  }
}

CodeCommentFormatter? commentFormatterFor(String? lang) => switch (lang) {
  'python' => DefaultCodeCommentFormatter(singleLinePrefix: '#'),
  'rust' ||
  'typescript' ||
  'javascript' ||
  'dart' ||
  'java' ||
  'kotlin' ||
  'csharp' ||
  'c' ||
  'go' => DefaultCodeCommentFormatter(
    singleLinePrefix: '//',
    multiLinePrefix: '/*',
    multiLineSuffix: '*/',
  ),
  _ => null,
};
