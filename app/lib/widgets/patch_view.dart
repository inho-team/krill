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
class PatchView extends StatelessWidget {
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
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final rows = [
      for (final file in splitPatch(patch)) ...[
        if (file.path.isNotEmpty) _header(file.path, file: true),
        if (file.binary) _header(l10n.review_binary_file),
        for (final hunk in file.hunks) ...[
          _header(_hunkTitle(hunk)),
          for (final line in hunk.lines) _patchRow(line),
        ],
      ],
      if (truncated) _header(l10n.d3_list_truncated),
    ];
    final list = ListView.builder(
      primary: false,
      padding: EdgeInsets.zero,
      itemCount: rows.length,
      itemBuilder: (context, index) {
        final row = rows[index];
        return Container(
          color: row.background,
          padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
          child: Text(
            row.text,
            style: row.style,
            softWrap: wrap,
            textDirection: TextDirection.ltr,
          ),
        );
      },
    );
    if (wrap) return list;

    return LayoutBuilder(
      builder: (context, constraints) => SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: SizedBox(
          width: math.max(
            constraints.hasBoundedWidth ? constraints.maxWidth : 0.0,
            _contentWidth(context, rows),
          ),
          child: list,
        ),
      ),
    );
  }
}

typedef _PatchRow = ({String text, TextStyle style, Color? background});

_PatchRow _header(String text, {bool file = false}) => (
  text: text,
  style: file ? KrillType.uiLabel : KrillType.uiMeta,
  background: file ? KrillColors.surfaceRaised : null,
);

_PatchRow _patchRow(PatchLine line) {
  final (prefix, background) = switch (line.kind) {
    PatchLineKind.context => (' ', null),
    PatchLineKind.added => ('+', KrillEditorColors.diffAdded),
    PatchLineKind.removed => ('−', KrillEditorColors.diffRemoved),
  };
  final text = line.text;
  return (
    text: '$prefix$text',
    style: KrillType.terminal,
    background: background,
  );
}

String _hunkTitle(PatchHunk hunk) {
  String range(int start, int count) => count == 1 ? '$start' : '$start,$count';
  final before = range(hunk.oldStart, hunk.oldCount);
  final after = range(hunk.newStart, hunk.newCount);
  return '@@ -$before +$after @@';
}

double _contentWidth(BuildContext context, List<_PatchRow> rows) {
  // One horizontal viewport needs the full extent, including offscreen rows.
  final painter = TextPainter(
    textDirection: TextDirection.ltr,
    textScaler: MediaQuery.textScalerOf(context),
    locale: Localizations.localeOf(context),
  );
  final style = DefaultTextStyle.of(context).style;
  var width = 0.0;
  for (final row in rows) {
    painter.text = TextSpan(text: row.text, style: style.merge(row.style));
    painter.layout();
    width = math.max(width, painter.width);
  }
  painter.dispose();
  return width.ceilToDouble() + 2 * KrillSpace.rowX;
}
