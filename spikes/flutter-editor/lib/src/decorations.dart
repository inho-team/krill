// ignore_for_file: deprecated_member_use
import 'package:flutter/material.dart';
import 'package:re_editor/re_editor.dart';

/// A style applied to `[start, end)` of one line, in UTF-16 offsets.
class RangeStyle {
  const RangeStyle(this.start, this.end, this.style);
  final int start;
  final int end;
  final TextStyle style;
}

/// Diagnostic severity, mapped to an underline colour like LSP clients do.
enum Severity { error, warning, info }

/// A diagnostic on a single line. LSP ranges spanning lines are split by the
/// caller into one [Diagnostic] per line.
class Diagnostic {
  const Diagnostic(this.line, this.start, this.end, this.severity, this.message);
  final int line;
  final int start;
  final int end;
  final Severity severity;
  final String message;

  Color get color => switch (severity) {
        Severity.error => const Color(0xfff14c4c),
        Severity.warning => const Color(0xffcca700),
        Severity.info => const Color(0xff3794ff),
      };
}

/// Flattens [span] into leaves with fully merged styles and re-splits them so
/// every [RangeStyle] boundary becomes a span boundary. Syntax colours from
/// the highlighter are kept; range styles are merged on top.
TextSpan applyRangeStyles(TextSpan span, List<RangeStyle> ranges) {
  if (ranges.isEmpty) return span;
  final leaves = <(String, TextStyle?)>[];
  void walk(InlineSpan node, TextStyle? inherited) {
    if (node is! TextSpan) return;
    final style = inherited == null ? node.style : inherited.merge(node.style);
    if (node.text != null && node.text!.isNotEmpty) {
      leaves.add((node.text!, style));
    }
    for (final child in node.children ?? const <InlineSpan>[]) {
      walk(child, style);
    }
  }

  walk(span, null);
  final cuts = <int>{};
  for (final r in ranges) {
    cuts
      ..add(r.start)
      ..add(r.end);
  }
  final children = <TextSpan>[];
  var offset = 0;
  for (final (text, style) in leaves) {
    final end = offset + text.length;
    final points = <int>[
      offset,
      ...cuts.where((c) => c > offset && c < end).toList()..sort(),
      end,
    ];
    for (var i = 0; i + 1 < points.length; i++) {
      final a = points[i];
      final b = points[i + 1];
      var merged = style ?? const TextStyle();
      for (final r in ranges) {
        if (r.start <= a && b <= r.end && r.start < r.end) {
          merged = merged.merge(r.style);
        }
      }
      children.add(TextSpan(text: text.substring(a - offset, b - offset), style: merged));
    }
    offset = end;
  }
  return TextSpan(children: children);
}

/// Builds a [CodeLineSpanBuilder] that draws diagnostics as wavy underlines
/// and the IME composing range as a plain underline. Both are arbitrary
/// character ranges, not syntax tokens.
CodeLineSpanBuilder decorationSpanBuilder({
  required List<Diagnostic> Function() diagnostics,
  required CodeLineEditingController Function() controller,
  void Function(int index, TextSpan span)? observe,
  bool Function()? showComposing,
}) {
  return ({
    required BuildContext context,
    required int index,
    required CodeLine codeLine,
    required TextSpan textSpan,
    required TextStyle style,
  }) {
    observe?.call(index, textSpan);
    final ranges = <RangeStyle>[];
    for (final d in diagnostics()) {
      if (d.line != index) continue;
      ranges.add(RangeStyle(
        d.start.clamp(0, codeLine.length),
        d.end.clamp(0, codeLine.length),
        TextStyle(
          decoration: TextDecoration.underline,
          decorationStyle: TextDecorationStyle.wavy,
          decorationColor: d.color,
          decorationThickness: 1.6,
        ),
      ));
    }
    final c = controller();
    final composing = c.composing;
    if ((showComposing?.call() ?? true) &&
        c.selection.extentIndex == index &&
        composing.isValid &&
        !composing.isCollapsed &&
        composing.end <= codeLine.length) {
      ranges.add(RangeStyle(
        composing.start,
        composing.end,
        const TextStyle(
          decoration: TextDecoration.underline,
          decorationColor: Color(0xffd2d4d9),
          decorationThickness: 2.5,
        ),
      ));
    }
    return applyRangeStyles(textSpan, ranges);
  };
}
