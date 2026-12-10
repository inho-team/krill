import 'package:flutter/painting.dart';
import 'package:flutter/foundation.dart';

import '../../theme/tokens.dart';
import '../decorations.dart';
import '../diagnostics.dart';
import '../protocol.dart';
import 'intel_bridge.dart' as fx;
import 'intel_document.dart';
import 'word_range.dart';

class IntelTheme {
  const IntelTheme({
    this.error = KrillColors.feedbackError,
    this.warning = KrillColors.feedbackWarning,
    this.muted = KrillColors.textMuted,
  });

  final Color error, warning, muted;
}

class IntelDecorations extends ChangeNotifier {
  IntelDecorations({
    required this.doc,
    required this.diagnostics,
    required this.syntax,
    this.theme = const IntelTheme(),
  }) {
    _currentPath = doc.path;
    _diagnostics = diagnostics.forPath(doc.path);
    diagnostics.addListener(_changed);
  }

  final IntelDocument doc;
  final EditorDiagnostics diagnostics;
  final Map<String, TextStyle> syntax;
  final IntelTheme theme;
  Map<int, List<fx.Span>> _semantic = const {};
  late String _currentPath;
  List<fx.Diagnostic> _diagnostics = const [];
  DocRange? _definitionLink;

  void setDefinitionLink(DocRange? range) {
    final current = _definitionLink;
    if (current == null && range == null) return;
    if (current != null &&
        range != null &&
        comparePositions(current.start, range.start) == 0 &&
        comparePositions(current.end, range.end) == 0) {
      return;
    }
    _definitionLink = range;
    notifyListeners();
  }

  void _changed() {
    final path = diagnostics.lastChangedPath;
    if (path == null || path == doc.path || _currentPath != doc.path) {
      _currentPath = doc.path;
      _diagnostics = diagnostics.forPath(_currentPath);
      notifyListeners();
    }
  }

  void setSemantic(Map<int, List<fx.Span>> byLine) {
    if (identical(byLine, _semantic)) return;
    _semantic = byLine;
    notifyListeners();
  }

  void clearSemanticLines(int from, int to, int lineDelta) {
    if (_semantic.isEmpty) return;
    setSemantic({
      for (final MapEntry(:key, :value) in _semantic.entries)
        if (key < from) key: value else if (key > to) key + lineDelta: value,
    });
  }

  List<RangeStyle> extraFor(int docLine) {
    final text = doc.lineText(docLine);
    if (text.isEmpty) return const [];
    return [
      for (final span in _semantic[docLine] ?? const <fx.Span>[])
        if (syntax[span.kind]?.color case final color?)
          RangeStyle(
            utf16Column(text, span.start),
            utf16Column(text, span.end),
            TextStyle(color: color),
          ),
      if (_definitionLink case final link? when link.start.line == docLine)
        RangeStyle(
          link.start.character,
          link.end.character,
          const TextStyle(
            decoration: TextDecoration.underline,
            decorationColor: KrillColors.accentBase,
          ),
        ),
      for (final underline in underlinesForLine(_diagnostics, docLine, text))
        RangeStyle(underline.start, underline.end, _underlineStyle(underline)),
    ];
  }

  TextStyle _underlineStyle(UnderlineRange underline) {
    final color = switch (underline.severity) {
      'error' => theme.error,
      'warning' => theme.warning,
      _ => theme.muted,
    };
    return TextStyle(
      color: underline.tags.contains('unnecessary') ? theme.muted : null,
      decoration: underline.tags.contains('deprecated')
          ? TextDecoration.combine([
              TextDecoration.underline,
              TextDecoration.lineThrough,
            ])
          : TextDecoration.underline,
      decorationStyle: underline.severity == 'hint'
          ? TextDecorationStyle.dotted
          : TextDecorationStyle.wavy,
      decorationColor: color,
    );
  }

  @override
  void dispose() {
    diagnostics.removeListener(_changed);
    super.dispose();
  }
}
