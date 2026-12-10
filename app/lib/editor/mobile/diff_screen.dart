import 'dart:async';
import 'dart:math';

import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../mobile/first_connection.dart';
import '../../mobile/fleet.dart';
import '../../model/protocol.dart';
import '../../theme/tokens.dart';
import '../desktop/path_links.dart';
import '../document.dart';
import '../protocol.dart';
import '../rpc.dart';
import '../syntax.dart';
import '../unified_diff.dart';
import 'changes_screen.dart';
import 'code_view.dart';
import 'inline_diff.dart';

class DiffScreen extends StatefulWidget {
  const DiffScreen({
    super.key,
    required this.fleet,
    required this.machineId,
    required this.root,
    required this.entry,
    required this.origin,
    this.syntax = rustSyntaxHighlighter,
  });

  final Fleet fleet;
  final String machineId, root;
  final GitEntry entry;
  final SessionRef origin;
  final SyntaxHighlighterFactory syntax;

  @override
  State<DiffScreen> createState() => _DiffScreenState();
}

class _DiffScreenState extends State<DiffScreen> {
  final _code = MobileCodeController();
  StreamSubscription<DocEvent>? _events;
  StreamSubscription<void>? _reconnected;
  EditorDocument? _doc;
  Timer? _debounce;
  SpanCache? _oldCache;
  String? _oldText, _oldPath;
  late String _relative = widget.entry.path;
  late String _absolute = resolveEditorPath(widget.root, _relative);
  List<DiffRow> _rows = const [];
  List<String> _lines = const [];
  List<PatchHunk> _hunks = const [];
  bool _binary = false, _truncated = false, _ready = false, _failed = false;
  int _request = 0, _topLine = 1;
  (int, int)? _range;
  (int, int)? _oldRange, _newRange;

  @override
  void initState() {
    super.initState();
    final machine = widget.fleet.machines[widget.machineId];
    if (machine != null) {
      final rpc = MachineEditorRpc(machine);
      _events = rpc.docEvents.listen(_onDocEvent);
      _reconnected = rpc.reconnected.listen((_) => _scheduleRefresh());
    }
    unawaited(_load());
  }

  void _onDocEvent(DocEvent event) {
    if (event.path != _absolute && event.path != _doc?.path) return;
    switch (event.kind) {
      case DocEventKind.disk:
      case DocEventKind.saved:
        _scheduleRefresh();
      case DocEventKind.renamed:
        final next = event.newPath;
        if (next == null) return;
        final normalizedRoot = widget.root
            .replaceAll('\\', '/')
            .replaceFirst(RegExp(r'/+$'), '');
        final normalizedNext = next.replaceAll('\\', '/');
        if (!normalizedNext.startsWith('$normalizedRoot/')) return;
        _debounce?.cancel();
        setState(() {
          _absolute = next;
          _relative = normalizedNext.substring(normalizedRoot.length + 1);
        });
        unawaited(_load());
      default:
        break;
    }
  }

  void _scheduleRefresh() {
    _debounce?.cancel();
    _debounce = Timer(
      const Duration(milliseconds: 500),
      () => unawaited(_load()),
    );
  }

  void _documentChanged() {
    if (mounted) setState(() {});
  }

  Future<JsonObject> _patch(EditorRpc rpc, String relative) async {
    final params = <String, dynamic>{
      'path': widget.root,
      'file': relative,
      'staged': false,
    };
    final work = await rpc.call('git.diff', params);
    if (work['text'] == '' && widget.entry.staged) {
      return rpc.call('git.diff', {...params, 'staged': true});
    }
    return work;
  }

  Future<void> _load() async {
    final request = ++_request;
    final relative = _relative;
    final preserveAnchor = _ready;
    try {
      final machine = widget.fleet.machines[widget.machineId];
      if (machine == null) throw const RpcFailure(-32004, 'unavailable');
      final rpc = MachineEditorRpc(machine);
      final patch = await _patch(rpc, relative);
      if (!mounted || request != _request) return;
      final binary = patch['binary'] == true;
      final truncated = patch['truncated'] == true;
      final text = patch['text'] as String? ?? '';
      final hunks = binary ? const <PatchHunk>[] : parseUnifiedDiff(text);
      String? snapshot = widget.entry.deleted ? '' : null;

      if (!binary && !widget.entry.deleted) {
        var doc = _doc;
        if (doc == null) {
          doc = EditorDocument(
            path: _absolute,
            rpc: rpc,
            syntax: widget.syntax,
            autoLease: false,
          );
          _doc = doc;
          doc.addListener(_documentChanged);
          await doc.open();
          if (!mounted || request != _request) return;
          _absolute = doc.path;
        }
        if (doc.isAttached) {
          snapshot = doc.dirty || doc.diskState == DiskState.changedOnDisk
              ? await _diskText(rpc, doc.path)
              : doc.diskState == DiskState.deletedOnDisk
              ? ''
              : doc.controller.text;
        }
      }

      final lines = snapshot == null
          ? const <String>[]
          : patchTextLines(snapshot);
      final rows = rowsFromPatch(hunks, newLineCount: lines.length);
      String? oldText;
      if (!truncated && !binary && snapshot != null && hunks.isNotEmpty) {
        try {
          oldText = reconstructOld(snapshot, hunks);
        } on DiffMismatch {
          // The file may have changed between the Git query and the snapshot.
        }
      }
      SpanCache? replacement;
      final replaceOld =
          oldText != _oldText || (oldText != null && _oldPath != _absolute);
      if (replaceOld && oldText != null) {
        final syntax = await widget.syntax(_absolute, oldText);
        if (syntax != null) replacement = SpanCache(syntax);
      }
      if (!mounted || request != _request) {
        replacement?.dispose();
        return;
      }
      if (replaceOld) {
        _oldCache?.dispose();
        _oldCache = replacement;
        _oldText = oldText;
        _oldPath = _absolute;
      }
      setState(() {
        _lines = lines;
        _hunks = hunks;
        _rows = rows;
        _binary = binary;
        _truncated = truncated;
        _ready = true;
        _failed = false;
        _range = _oldRange = _newRange = null;
      });
      final anchor = _rowForLine(_topLine);
      if (preserveAnchor && anchor >= 0) _code.jumpToRow(anchor);
    } catch (_) {
      if (mounted && request == _request) {
        setState(() {
          _ready = true;
          _failed = true;
        });
      }
    }
  }

  Future<String?> _diskText(EditorRpc rpc, String path) async {
    try {
      return (await rpc.call('fs.read', {'path': path}))['text'] as String?;
    } on RpcFailure {
      return null;
    }
  }

  int _rowForLine(int line) => _rows.indexWhere(
    (row) => switch (row) {
      CodeRow(:final newLine) => newLine == line,
      FoldRow(:final fromNew, :final toNew) => fromNew <= line && line <= toNew,
    },
  );

  void _viewport(int first, int last) {
    if (_range == (first, last)) return;
    _range = (first, last);
    final current = <int>[];
    final removed = <int>[];
    for (var i = first; i <= last; i++) {
      if (_rows[i] case CodeRow(:final oldLine, :final newLine)) {
        if (newLine != null) {
          current.add(newLine - 1);
        } else if (oldLine != null) {
          removed.add(oldLine - 1);
        }
      }
    }
    if (current.isNotEmpty) _topLine = current.first + 1;
    if (current.isNotEmpty && _newRange != (current.first, current.last)) {
      _newRange = (current.first, current.last);
      _doc?.spanCache?.request(current.first, current.last);
    }
    if (removed.isNotEmpty && _oldRange != (removed.first, removed.last)) {
      _oldRange = (removed.first, removed.last);
      _oldCache?.request(removed.first, removed.last);
    }
  }

  void _expand(int index) {
    final fold = _rows[index] as FoldRow;
    if (fold.toNew > _lines.length) return;
    var shift = 0;
    for (final hunk in _hunks) {
      final consumed = hunk.newCount == 0
          ? hunk.newStart
          : hunk.newStart + hunk.newCount - 1;
      if (consumed >= fold.fromNew) break;
      shift += hunk.oldCount - hunk.newCount;
    }
    setState(() {
      _rows = [
        ..._rows.take(index),
        for (var line = fold.fromNew; line <= fold.toNew; line++)
          CodeRow(PatchLineKind.context, line + shift, line, _lines[line - 1]),
        ..._rows.skip(index + 1),
      ];
      _range = null;
    });
    _code.jumpToRow(index);
  }

  List<SyntaxSpan>? _syntaxFor(CodeRow row) => row.newLine == null
      ? _oldCache?.line(row.oldLine! - 1)
      : _doc?.dirty == true
      ? null
      : _doc?.spanCache?.line(row.newLine! - 1);

  @override
  void dispose() {
    _debounce?.cancel();
    unawaited(_events?.cancel());
    unawaited(_reconnected?.cancel());
    _oldCache?.dispose();
    if (_doc case final doc?) {
      doc.removeListener(_documentChanged);
      unawaited(doc.close().whenComplete(doc.dispose));
    }
    _code.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final failure = _doc?.failure == OpenFailure.binary;
    return Scaffold(
      appBar: AppBar(title: MobileTitle(editorBasename(_relative))),
      body: SafeArea(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            _Strip(_relative),
            if (_truncated) _Strip(copy.editor_m_diff_truncated),
            if (_doc?.dirty == true) _Strip(copy.editor_m_dirty_elsewhere),
            Expanded(
              child: switch ((_ready, _failed, _binary || failure)) {
                (false, _, _) => const Center(
                  child: CircularProgressIndicator(),
                ),
                (_, true, _) => Center(child: Text(copy.editor_m_diff_error)),
                (_, _, true) => Center(child: Text(copy.editor_m_binary)),
                _ when _rows.isEmpty => Center(
                  child: Text(copy.editor_m_diff_empty),
                ),
                _ => ListenableBuilder(
                  listenable: Listenable.merge([_oldCache, _doc?.spanCache]),
                  builder: (context, _) => MobileCodeView(
                    controller: _code,
                    itemCount: _rows.length,
                    maxLineNumber: _rows.fold(
                      _lines.length,
                      (limit, row) => switch (row) {
                        CodeRow(:final oldLine, :final newLine) => max(
                          limit,
                          max(oldLine ?? 0, newLine ?? 0),
                        ),
                        _ => limit,
                      },
                    ),
                    rowBuilder: (index) => _rows[index],
                    onViewportChanged: _viewport,
                    onFoldTap: _lines.isEmpty ? null : _expand,
                    syntaxFor: _syntaxFor,
                  ),
                ),
              },
            ),
          ],
        ),
      ),
    );
  }
}

class _Strip extends StatelessWidget {
  const _Strip(this.label);

  final String label;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(
      horizontal: KrillSpace.mobileEdge,
      vertical: 6,
    ),
    child: Text(label, style: KrillType.mobileMeta),
  );
}
