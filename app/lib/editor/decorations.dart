import 'package:flutter/painting.dart';
import 'package:re_editor/re_editor.dart';

import 'document.dart';
import 'syntax.dart';

class RangeStyle {
  const RangeStyle(this.start, this.end, this.style);
  final int start, end;
  final TextStyle style;
}

TextSpan applyRangeStyles(
  String text,
  TextStyle base,
  List<RangeStyle> ranges,
) {
  if (ranges.isEmpty || text.isEmpty) return TextSpan(text: text, style: base);
  final boundaries = <int>{0, text.length};
  for (final range in ranges) {
    boundaries.add(range.start.clamp(0, text.length));
    boundaries.add(range.end.clamp(0, text.length));
  }
  final ordered = boundaries.toList()..sort();
  return TextSpan(
    style: base,
    children: [
      for (var i = 1; i < ordered.length; i++)
        TextSpan(
          text: text.substring(ordered[i - 1], ordered[i]),
          style: ranges.fold<TextStyle?>(null, (style, range) {
            if (range.start >= ordered[i] || range.end <= ordered[i - 1]) {
              return style;
            }
            return style?.merge(range.style) ?? range.style;
          }),
        ),
    ],
  );
}

CodeLineSpanBuilder editorSpanBuilder({
  required EditorDocument doc,
  required SpanCache? cache,
  required Map<String, TextStyle> styles,
  List<RangeStyle> Function(int docLine)? extra,
}) =>
    ({
      required context,
      required index,
      required codeLine,
      required textSpan,
      required style,
    }) {
      final line = doc.docLineOf(index);
      final syntax = cache?.line(line) ?? const [];
      final ranges = [
        for (final span in syntax)
          if (styles[span.kind] case final decoration?)
            RangeStyle(span.start, span.end, decoration),
        ...?extra?.call(line),
      ];
      return ranges.isEmpty
          ? textSpan
          : applyRangeStyles(codeLine.text, style, ranges);
    };
