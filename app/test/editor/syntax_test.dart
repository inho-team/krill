import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/editor/syntax.dart';

class HighlightFake implements SyntaxHighlighter {
  final requests = <(int, int, int, Completer<SpansResult>)>[];
  bool disposed = false;

  @override
  void edit(List<Change> changes, int version) {}

  @override
  Future<SpansResult> spans(int seq, int first, int last) {
    final result = Completer<SpansResult>();
    requests.add((seq, first, last, result));
    return result.future;
  }

  @override
  void dispose() => disposed = true;
}

void main() {
  test(
    'identical viewport requests share one fetch per document version',
    () async {
      final highlighter = HighlightFake();
      final cache = SpanCache(highlighter);
      addTearDown(cache.dispose);
      cache.request(40, 60);
      cache.request(40, 60);
      final first = highlighter.requests.first;
      first.$4.complete(
        SpansResult(first.$1, 0, [
          const LineSpans(50, [SyntaxSpan(0, 2, 'keyword')]),
        ]),
      );
      await Future<void>.delayed(Duration.zero);
      cache.request(40, 60);
      expect(highlighter.requests, hasLength(1));
      expect(cache.line(50)!.single.kind, 'keyword');

      cache.onChanges([
        const Change(range: DocRange(Pos(50, 0), Pos(50, 0)), text: '// '),
      ], version: 1);
      expect(cache.line(50), isNull);
      cache.request(40, 60);
      await Future<void>.delayed(Duration.zero);
      expect(highlighter.requests, hasLength(2));
      final second = highlighter.requests.last;
      second.$4.complete(
        SpansResult(second.$1, 1, [
          const LineSpans(50, [SyntaxSpan(0, 7, 'comment')]),
        ]),
      );
      await Future<void>.delayed(Duration.zero);
      final span = cache.line(50)!.single;
      expect((span.start, span.end, span.kind), (0, 7, 'comment'));
    },
  );

  test('only_latest_seq_applied_and_request_widens_by_50', () async {
    final highlighter = HighlightFake();
    final cache = SpanCache(highlighter);
    cache.request(100, 140);
    cache.request(110, 150);
    final first = highlighter.requests.first;
    final second = highlighter.requests.last;
    expect((first.$2, first.$3), (50, 190));
    second.$4.complete(
      const SpansResult(2, 0, [
        LineSpans(120, [SyntaxSpan(0, 2, 'keyword')]),
      ]),
    );
    first.$4.complete(
      const SpansResult(1, 0, [
        LineSpans(120, [SyntaxSpan(0, 2, 'string')]),
      ]),
    );
    await Future<void>.delayed(Duration.zero);
    expect(cache.line(120)!.single.kind, 'keyword');
    cache.dispose();
    expect(highlighter.disposed, isTrue);
  });

  test('stale_version_response_dropped_and_rerequested', () async {
    final highlighter = HighlightFake();
    final cache = SpanCache(highlighter);
    cache.request(30, 50);
    cache.onChanges([
      const Change(range: DocRange(Pos(0, 0), Pos(0, 0)), text: 'fn'),
    ], version: 6);
    highlighter.requests.first.$4.complete(const SpansResult(1, 5, []));
    await Future<void>.delayed(Duration.zero);
    expect(highlighter.requests, hasLength(2));
    cache.dispose();
  });
}
