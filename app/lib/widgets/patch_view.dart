import 'dart:convert';
import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../editor/unified_diff.dart';
import '../l10n/app_localizations.dart';
import '../theme/tokens.dart';

/// The changes for one file in a unified patch.
class PatchFile {
  const PatchFile({
    required this.path,
    required this.hunks,
    required this.binary,
  });

  final String path;
  final List<PatchHunk> hunks;
  final bool binary;
}

/// Splits a Git patch into files, or returns one unnamed file for a raw diff.
List<PatchFile> splitPatch(String unified) {
  final files = <PatchFile>[];
  final lines = unified.split('\n');
  int? start;
  for (var index = 0; index < lines.length; index++) {
    if (!lines[index].startsWith('diff --git ')) continue;
    if (start != null) {
      files.add(_parseFile(lines.sublist(start, index)));
    }
    start = index;
  }
  if (start == null) return [_parseFile(lines, hasHeader: false)];
  files.add(_parseFile(lines.sublist(start)));
  return files;
}

PatchFile _parseFile(List<String> lines, {bool hasHeader = true}) {
  String? before;
  String? after;
  String? movedTo;
  var binary = false;
  for (final raw in lines) {
    final line = _stripCarriageReturn(raw);
    if (line.startsWith('@@ ')) break;
    if (line.startsWith('--- ')) {
      before = _prefixedPath(line.substring(4), 'a/');
    }
    if (line.startsWith('+++ ')) after = _prefixedPath(line.substring(4), 'b/');
    if (line.startsWith('rename to ')) movedTo = _gitPath(line.substring(10));
    if (line.startsWith('copy to ')) movedTo = _gitPath(line.substring(8));
    if (line == 'GIT binary patch' ||
        (line.startsWith('Binary files ') && line.endsWith(' differ'))) {
      binary = true;
      break;
    }
  }
  final path = after ?? before ?? movedTo;
  return PatchFile(
    path: hasHeader
        ? path ?? _headerPath(_stripCarriageReturn(lines.first))
        : '',
    hunks: binary ? const [] : parseUnifiedDiff(lines.join('\n')),
    binary: binary,
  );
}

String _stripCarriageReturn(String line) =>
    line.endsWith('\r') ? line.substring(0, line.length - 1) : line;

String? _prefixedPath(String value, String prefix) {
  // Git appends a tab separator to some unquoted file markers.
  final path = _gitPath(value.split('\t').first);
  return path.startsWith(prefix) ? path.substring(prefix.length) : null;
}

final _matchingPaths = RegExp(r'^a/(.*) b/\1$');
final _quotedSource = RegExp(r'^"(?:[^"\\]|\\.)*" ');

String _headerPath(String header) {
  final paths = header.substring('diff --git '.length);
  final samePath = _matchingPaths.firstMatch(paths);
  if (samePath != null) return samePath[1]!;
  final quotedSource = _quotedSource.firstMatch(paths);
  if (quotedSource != null) {
    return _prefixedPath(paths.substring(quotedSource.end), 'b/') ?? '';
  }
  final destination = math.max(
    paths.lastIndexOf(' b/'),
    paths.lastIndexOf(' "b/'),
  );
  return destination < 0
      ? ''
      : _prefixedPath(paths.substring(destination + 1), 'b/') ?? '';
}

final _gitEscape = RegExp(r'\\([0-7]{3}|.)');
const _gitEscapes = {
  'a': 7,
  'b': 8,
  't': 9,
  'n': 10,
  'v': 11,
  'f': 12,
  'r': 13,
  '"': 34,
  r'\': 92,
};

String _gitPath(String value) {
  if (value.length < 2 || !value.startsWith('"') || !value.endsWith('"')) {
    return value;
  }
  // Git quotes non-ASCII bytes in octal, so decode the combined UTF-8 bytes.
  final quoted = value.substring(1, value.length - 1);
  final bytes = <int>[];
  var start = 0;
  for (final match in _gitEscape.allMatches(quoted)) {
    bytes.addAll(utf8.encode(quoted.substring(start, match.start)));
    final escape = match[1]!;
    final byte = escape.length == 3
        ? int.tryParse(escape, radix: 8)
        : _gitEscapes[escape];
    if (byte == null || byte > 255) return quoted;
    bytes.add(byte);
    start = match.end;
  }
  bytes.addAll(utf8.encode(quoted.substring(start)));
  return utf8.decode(bytes, allowMalformed: true);
}

/// Displays a unified patch with lazily built rows.
///
/// If the parent has unbounded height, the caller must provide a height
/// constraint, such as a [SizedBox], so the list can keep building rows lazily.
class PatchView extends StatefulWidget {
  const PatchView({
    super.key,
    required this.patch,
    this.truncated = false,
    this.wrap = false,
  });

  final String patch;
  final bool truncated;
  final bool wrap;

  @override
  State<PatchView> createState() => PatchViewState();
}

@visibleForTesting
class PatchViewState extends State<PatchView> {
  late _PatchRows _rows;

  @visibleForTesting
  Object get debugRowCache => _rows;

  @override
  void initState() {
    super.initState();
    _rows = _PatchRows(widget.patch);
  }

  @override
  void didUpdateWidget(covariant PatchView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.patch != widget.patch) _rows = _PatchRows(widget.patch);
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final rows = _rows.all;
    final wrap = widget.wrap;
    final list = ListView.builder(
      primary: false,
      padding: EdgeInsets.zero,
      itemCount: rows.length + (widget.truncated ? 1 : 0),
      itemBuilder: (context, index) {
        final row = index == rows.length
            ? _header(l10n.d3_list_truncated)
            : rows[index];
        return Container(
          color: row.background,
          padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
          child: Text(
            row.displayText(l10n),
            style: row.style,
            softWrap: wrap,
            textDirection: TextDirection.ltr,
          ),
        );
      },
    );
    if (wrap) return list;

    final contentWidth = _contentWidth();
    return LayoutBuilder(
      builder: (context, constraints) => SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: SizedBox(
          width: math.max(
            constraints.hasBoundedWidth ? constraints.maxWidth : 0.0,
            contentWidth,
          ),
          child: list,
        ),
      ),
    );
  }

  double _contentWidth() {
    final painter = TextPainter(
      textDirection: TextDirection.ltr,
      textScaler: MediaQuery.textScalerOf(context),
      locale: Localizations.localeOf(context),
    );
    final style = DefaultTextStyle.of(context).style;
    final bold = MediaQuery.boldTextOf(context);
    try {
      return measureContentWidth((text, rowStyle) {
        var effectiveStyle = style.merge(rowStyle);
        if (bold) {
          effectiveStyle = effectiveStyle.copyWith(fontWeight: FontWeight.bold);
        }
        painter.text = TextSpan(text: text, style: effectiveStyle);
        painter.layout();
        return painter.width;
      });
    } finally {
      painter.dispose();
    }
  }

  @visibleForTesting
  double measureContentWidth(double Function(String, TextStyle) measure) {
    final l10n = AppLocalizations.of(context);
    final (longest, columns) = _rows.longestLine;
    var width = 0.0;
    if (columns > 0) {
      final cellWidth = measure('0', KrillType.terminal);
      // Font fallback can deviate from cell widths, so check the widest line.
      width = math.max(
        columns * cellWidth,
        measure(longest, KrillType.terminal),
      );
    }
    for (final row in _rows.headers) {
      width = math.max(width, measure(row.displayText(l10n), row.style));
    }
    if (widget.truncated) {
      width = math.max(
        width,
        measure(l10n.d3_list_truncated, KrillType.uiMeta),
      );
    }
    return width.ceilToDouble() + 2 * KrillSpace.rowX;
  }
}

class _PatchRows {
  _PatchRows(String patch)
    : all = [
        for (final file in splitPatch(patch)) ...[
          if (file.path.isNotEmpty) _header(file.path, file: true),
          if (file.binary) const _PatchRow('', KrillType.uiMeta, binary: true),
          for (final hunk in file.hunks) ...[
            _header(_hunkTitle(hunk)),
            for (final line in hunk.lines) _patchRow(line),
          ],
        ],
      ];

  final List<_PatchRow> all;
  late final headers = all.where((row) => !row.isPatchLine).toList();
  late final longestLine = _findLongestLine();

  (String, int) _findLongestLine() {
    var longest = '';
    var maxColumns = 0;
    for (final row in all) {
      if (!row.isPatchLine) continue;
      final columns = _displayColumns(row.text);
      if (columns > maxColumns) {
        longest = row.text;
        maxColumns = columns;
      }
    }
    return (longest, maxColumns);
  }
}

class _PatchRow {
  const _PatchRow(
    this.text,
    this.style, {
    this.background,
    this.binary = false,
  });

  final String text;
  final TextStyle style;
  final Color? background;
  final bool binary;

  bool get isPatchLine => style == KrillType.terminal;

  String displayText(AppLocalizations l10n) =>
      binary ? l10n.review_binary_file : text;
}

_PatchRow _header(String text, {bool file = false}) => _PatchRow(
  text,
  file ? KrillType.uiLabel : KrillType.uiMeta,
  background: file ? KrillColors.surfaceRaised : null,
);

_PatchRow _patchRow(PatchLine line) {
  final (prefix, background) = switch (line.kind) {
    PatchLineKind.context => (' ', null),
    PatchLineKind.added => ('+', KrillEditorColors.diffAdded),
    PatchLineKind.removed => ('−', KrillEditorColors.diffRemoved),
  };
  final text = line.text;
  return _PatchRow('$prefix$text', KrillType.terminal, background: background);
}

String _hunkTitle(PatchHunk hunk) {
  String range(int start, int count) => count == 1 ? '$start' : '$start,$count';
  final before = range(hunk.oldStart, hunk.oldCount);
  final after = range(hunk.newStart, hunk.newCount);
  return '@@ -$before +$after @@';
}

int _displayColumns(String text) {
  var columns = 0;
  for (final rune in text.runes) {
    if (rune == 0x09) {
      columns += 8 - columns % 8;
    } else {
      columns += _isWide(rune) ? 2 : 1;
    }
  }
  return columns;
}

// Common East Asian wide/fullwidth blocks and emoji.
bool _isWide(int rune) =>
    (rune >= 0x1100 && rune <= 0x115f) ||
    (rune >= 0x2e80 && rune <= 0xa4cf) ||
    (rune >= 0xac00 && rune <= 0xd7a3) ||
    (rune >= 0xf900 && rune <= 0xfaff) ||
    (rune >= 0xfe10 && rune <= 0xfe19) ||
    (rune >= 0xfe30 && rune <= 0xfe6f) ||
    (rune >= 0xff01 && rune <= 0xff60) ||
    (rune >= 0xffe0 && rune <= 0xffe6) ||
    (rune >= 0x1f200 && rune <= 0x1faff) ||
    (rune >= 0x20000 && rune <= 0x3fffd);
