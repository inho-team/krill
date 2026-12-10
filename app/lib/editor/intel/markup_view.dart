import 'package:material_ui/material_ui.dart';

import '../../theme/tokens.dart';
import '../decorations.dart';
import '../syntax.dart';

sealed class MarkupBlock {
  const MarkupBlock();
}

class Paragraph extends MarkupBlock {
  const Paragraph(this.text);
  final String text;
}

class CodeBlock extends MarkupBlock {
  const CodeBlock(this.lang, this.code);
  final String lang, code;
}

class DiagnosticMarkup extends MarkupBlock {
  const DiagnosticMarkup(this.severity, this.message);
  final String severity, message;
}

Widget diagnosticGlyph(String severity) {
  final (IconData icon, Color color) = switch (severity) {
    'error' => (Icons.error_outline, KrillColors.feedbackError),
    'warning' => (Icons.warning_amber, KrillColors.feedbackWarning),
    _ => (Icons.info_outline, KrillColors.textMuted),
  };
  return Icon(icon, size: KrillSizes.icon, color: color);
}

List<MarkupBlock> parseMarkdown(String markdown) {
  final blocks = <MarkupBlock>[];
  final buffer = <String>[];
  String? language;
  void paragraph() {
    if (buffer.isEmpty) return;
    blocks.add(Paragraph(buffer.join('\n')));
    buffer.clear();
  }

  for (final line in markdown.split('\n')) {
    final trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      if (language != null) {
        blocks.add(CodeBlock(language, buffer.join('\n')));
        buffer.clear();
        language = null;
      } else {
        paragraph();
        language = trimmed
            .substring(3)
            .split(RegExp(r'[, \t]'))
            .first
            .toLowerCase();
      }
    } else if (trimmed.isEmpty && language == null) {
      paragraph();
    } else {
      buffer.add(line);
    }
  }
  if (language != null) {
    blocks.add(CodeBlock(language, buffer.join('\n')));
  } else {
    paragraph();
  }
  return blocks;
}

final _inline = RegExp(r'`([^`]+)`|\*\*([^*]+)\*\*');

List<TextSpan> inlineMarkup(String text) {
  final spans = <TextSpan>[];
  var start = 0;
  for (final token in _inline.allMatches(text)) {
    if (token.start > start) {
      spans.add(TextSpan(text: text.substring(start, token.start)));
    }
    if (token[1] case final code?) {
      spans.add(TextSpan(text: code, style: KrillType.editor));
    } else {
      spans.add(
        TextSpan(
          text: token[2],
          style: const TextStyle(fontWeight: FontWeight.bold),
        ),
      );
    }
    start = token.end;
  }
  if (start < text.length) spans.add(TextSpan(text: text.substring(start)));
  return spans;
}

class MarkupView extends StatelessWidget {
  const MarkupView({super.key, required this.blocks});
  final List<MarkupBlock> blocks;

  @override
  Widget build(BuildContext context) => ConstrainedBox(
    constraints: const BoxConstraints(maxWidth: 480, maxHeight: 320),
    child: SingleChildScrollView(
      padding: const EdgeInsets.all(KrillSpace.rowX),
      child: SelectionArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          spacing: KrillSpace.rowGap,
          children: [
            for (final block in blocks)
              switch (block) {
                Paragraph(:final text) => Text.rich(
                  TextSpan(children: inlineMarkup(text)),
                ),
                CodeBlock() => _Code(block: block),
                DiagnosticMarkup(:final severity, :final message) => Row(
                  mainAxisSize: MainAxisSize.min,
                  spacing: KrillSpace.rowGap,
                  children: [
                    diagnosticGlyph(severity),
                    Flexible(child: Text(message)),
                  ],
                ),
              },
          ],
        ),
      ),
    ),
  );
}

class _Code extends StatefulWidget {
  const _Code({required this.block});
  final CodeBlock block;

  @override
  State<_Code> createState() => _CodeState();
}

class _CodeState extends State<_Code> {
  late Future<SpansResult?> _spans = _highlight(widget.block);

  @override
  void didUpdateWidget(_Code oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.block.lang != widget.block.lang ||
        oldWidget.block.code != widget.block.code) {
      _spans = _highlight(widget.block);
    }
  }

  static const _extensions = {
    'rust': 'rs',
    'rs': 'rs',
    'typescript': 'ts',
    'ts': 'ts',
    'javascript': 'js',
    'js': 'js',
    'dart': 'dart',
    'java': 'java',
    'kotlin': 'kt',
    'kt': 'kt',
    'csharp': 'cs',
    'cs': 'cs',
    'c': 'c',
    'python': 'py',
    'py': 'py',
    'go': 'go',
  };

  Future<SpansResult?> _highlight(CodeBlock block) async {
    final extension = _extensions[block.lang];
    if (extension == null || block.code.length > 32000) return null;
    SyntaxHighlighter? parser;
    try {
      parser = await rustSyntaxHighlighter('/hover.$extension', block.code);
      return await parser?.spans(1, 0, '\n'.allMatches(block.code).length);
    } catch (_) {
      return null;
    } finally {
      parser?.dispose();
    }
  }

  @override
  Widget build(BuildContext context) => FutureBuilder<SpansResult?>(
    future: _spans,
    builder: (context, snapshot) {
      final data = snapshot.data;
      if (data == null) return Text(widget.block.code, style: KrillType.editor);
      final code = widget.block.code.split('\n');
      final byLine = {for (final line in data.lines) line.line: line.spans};
      return Text.rich(
        TextSpan(
          style: KrillType.editor,
          children: [
            for (var i = 0; i < code.length; i++) ...[
              if (i != 0) const TextSpan(text: '\n'),
              applyRangeStyles(code[i], KrillType.editor, [
                for (final span in byLine[i] ?? const <SyntaxSpan>[])
                  if (KrillEditorColors.syntax[span.kind] case final color?)
                    RangeStyle(span.start, span.end, TextStyle(color: color)),
              ]),
            ],
          ],
        ),
      );
    },
  );
}
