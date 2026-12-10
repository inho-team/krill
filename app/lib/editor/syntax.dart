import 'dart:async';
import 'dart:math';
import 'dart:typed_data';

import 'package:flutter/foundation.dart';
import 'package:flutter_rust_bridge/flutter_rust_bridge_for_generated.dart'
    show PlatformInt64Util;

import '../bridge/highlighter.dart';
import '../src/rust/api/editor.dart' as rust;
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

Future<SyntaxHighlighter?> rustSyntaxHighlighter(
  String path,
  String text,
) async {
  final native = await rust.Highlighter.forPath(path: path, text: text);
  return native == null ? null : _RustSyntax(native);
}

class _RustSyntax implements SyntaxHighlighter {
  _RustSyntax(this._native);
  final rust.Highlighter _native;

  static rust.Position _position(Pos pos) =>
      rust.Position(line: pos.line, character: pos.character);

  @override
  void edit(List<Change> changes, int version) {
    final newVersion = PlatformInt64Util.from(version);
    if (_repeatedLineRanges(changes) case final ranges?) {
      _native.editSameLine(
        ranges: ranges,
        text: changes.first.text,
        newVersion: newVersion,
      );
      return;
    }
    _native.edit(
      changes: [
        for (final change in changes)
          rust.Change(range: _range(change.range), text: change.text),
      ],
      newVersion: newVersion,
    );
  }

  static Uint32List? _repeatedLineRanges(List<Change> changes) {
    if (changes.length < 16) return null;
    final text = changes.first.text;
    if (text.contains('\n') || text.contains('\r')) return null;
    const maxU32 = 0xffffffff;
    final ranges = Uint32List(changes.length * 3);
    var offset = 0;
    for (final change in changes) {
      final range = change.range;
      if (range == null || change.text != text) return null;
      final DocRange(:start, :end) = range;
      if (start.line != end.line ||
          start.line < 0 ||
          start.line > maxU32 ||
          start.character < 0 ||
          start.character > end.character ||
          end.character > maxU32) {
        return null;
      }
      ranges[offset++] = start.line;
      ranges[offset++] = start.character;
      ranges[offset++] = end.character;
    }
    return ranges;
  }

  static rust.Range? _range(DocRange? range) => range == null
      ? null
      : rust.Range(start: _position(range.start), end: _position(range.end));

  @override
  Future<SpansResult> spans(int seq, int first, int last) async {
    final result = await _native.spans(
      seq: BigInt.from(seq),
      firstLine: first,
      lastLine: last,
    );
    return SpansResult(result.seq.toInt(), result.version.toInt(), [
      for (final line in result.lines)
        LineSpans(line.line, [
          for (final span in line.spans)
            SyntaxSpan(span.start, span.end, span.kind),
        ]),
    ]);
  }

  @override
  void dispose() => _native.close();
}

class SpanCache extends ChangeNotifier {
  SpanCache(this._highlighter);

  final SyntaxHighlighter _highlighter;
  Map<int, List<SyntaxSpan>> _lines = {};
  int _seq = 0;
  int _version = 0;
  bool _disposed = false;
  (int, int)? _viewport;
  (int, int, int)? _requested;
  bool _editRequestScheduled = false;

  List<SyntaxSpan>? line(int docLine) => _lines[docLine];

  void onChanges(List<Change> changes, {int? version}) {
    _version = version ?? _version + 1;
    for (final change in changes) {
      final range = change.range;
      if (range == null) {
        _lines.clear();
        continue;
      }
      if (range.start.line == range.end.line && !change.text.contains('\n')) {
        _lines.remove(range.start.line);
        continue;
      }
      final inserted = '\n'.allMatches(change.text).length;
      final delta = inserted - (range.end.line - range.start.line);
      _lines = {
        for (final entry in _lines.entries)
          if (entry.key < range.start.line)
            entry.key: entry.value
          else if (entry.key > range.end.line)
            entry.key + delta: entry.value,
      };
    }
    if (_viewport != null && !_editRequestScheduled) {
      _editRequestScheduled = true;
      scheduleMicrotask(() {
        if (!_editRequestScheduled || _disposed) return;
        _editRequestScheduled = false;
        if (_viewport case (final first, final last)) request(first, last);
      });
    }
  }

  void request(int first, int last) {
    if (_disposed) return;
    _viewport = (first, last);
    final request = (_version, max(0, first - 50), last + 50);
    if (_requested == request) return;
    _requested = request;
    unawaited(_fetch(++_seq, request.$2, request.$3));
  }

  Future<void> _fetch(int seq, int first, int last) async {
    try {
      final response = await _highlighter.spans(seq, first, last);
      if (_disposed || seq != _seq) return;
      if (response.seq != seq) {
        _requested = null;
        return;
      }
      if (response.version < _version) {
        _requested = null;
        _editRequestScheduled = false;
        if (_viewport case (final first, final last)) request(first, last);
        return;
      }
      _lines = {for (final line in response.lines) line.line: line.spans};
      notifyListeners();
    } catch (_) {
      // Parsing is optional and a closed document can abandon a request.
      if (seq == _seq) _requested = null;
    }
  }

  @override
  void dispose() {
    _disposed = true;
    _lines.clear();
    _highlighter.dispose();
    super.dispose();
  }
}
