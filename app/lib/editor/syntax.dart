import 'protocol.dart';

class SyntaxSpan {
  const SyntaxSpan(this.start, this.end, this.kind);
  final int start, end;
  final String kind;
}

class LineSpans {
  const LineSpans(this.line, this.spans);
  final int line;
  final List<SyntaxSpan> spans;
}

class SpansResult {
  const SpansResult(this.seq, this.version, this.lines);
  final int seq, version;
  final List<LineSpans> lines;
}

abstract interface class SyntaxHighlighter {
  void edit(List<Change> changes, int version);
  Future<SpansResult> spans(int seq, int first, int last);
  void dispose();
}

typedef SyntaxHighlighterFactory = Future<SyntaxHighlighter?> Function(
  String path,
  String text,
);
