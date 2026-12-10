import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../mobile/connection_line.dart';
import '../../mobile/first_connection.dart';
import '../../mobile/fleet.dart';
import '../../theme/tokens.dart';
import '../desktop/path_links.dart';
import '../diagnostics.dart';
import '../document.dart';
import '../protocol.dart';
import '../syntax.dart';
import '../intel/intel_bridge.dart' show Diagnostic;
import '../unified_diff.dart';
import 'code_view.dart';
import 'diagnostics_feed.dart';
import 'diagnostics_sheet.dart';
import 'inline_diff.dart';
import 'lease_banner.dart';
import 'line_comment.dart';
import 'line_comment_sheet.dart';
import 'mobile_doc.dart';

typedef OpenMobileEdit = void Function(
  BuildContext context,
  MobileDoc document,
  int? line,
);

class FileScreen extends StatefulWidget {
  const FileScreen({
    super.key,
    required this.fleet,
    required this.machineId,
    required this.root,
    required this.path,
    required this.origin,
    this.initialLine,
    this.document,
    this.diagnostics,
    this.onEdit,
    this.syntax = rustSyntaxHighlighter,
  });

  final Fleet fleet;
  final String machineId, root, path;
  final SessionRef origin;
  final int? initialLine;
  final MobileDoc? document;
  final EditorDiagnostics? diagnostics;
  final OpenMobileEdit? onEdit;
  final SyntaxHighlighterFactory syntax;

  @override
  State<FileScreen> createState() => _FileScreenState();
}

class _FileScreenState extends State<FileScreen> {
  final _code = MobileCodeController();
  MobileEditorRpc? _rpc;
  MobileDiagnostics? _retainedDiagnostics;
  EditorDiagnostics? get _diagnostics =>
      widget.diagnostics ?? _retainedDiagnostics?.diagnostics;
  MobileDoc? _doc;
  bool _ready = false;
  int? _visibleLine;

  @override
  void initState() {
    super.initState();
    _doc = widget.document;
    if (_doc == null) {
      _retainedDiagnostics = MobileDiagnostics.retain(
        widget.fleet,
        widget.machineId,
      );
    }
    _diagnostics?.addListener(_diagnosticsChanged);
    if (_doc == null) {
      unawaited(_open());
    } else {
      _ready = true;
    }
    if (widget.initialLine case final line?) _code.jumpToRow(line - 1);
  }

  Future<void> _open() async {
    final machine = widget.fleet.machines[widget.machineId];
    if (machine == null) {
      setState(() => _ready = true);
      return;
    }
    final rpc = _rpc = MobileEditorRpc(widget.fleet, widget.machineId);
    final opened = await MobileDoc.open(
      machine,
      widget.path,
      rpc: rpc,
      syntax: widget.syntax,
      shift: _diagnostics?.shift,
      removeDiagnostics: _diagnostics?.remove,
    );
    if (!mounted) {
      await opened.close();
      rpc.dispose();
      _retainedDiagnostics?.release();
      return;
    }
    setState(() {
      _doc = opened;
      _ready = true;
    });
  }

  void _edit() {
    if (_doc case final doc? when doc.connected) {
      widget.onEdit?.call(context, doc, _visibleLine ?? widget.initialLine);
    }
  }

  @override
  void dispose() {
    _diagnostics?.removeListener(_diagnosticsChanged);
    _code.dispose();
    if (widget.document == null && _rpc == null) {
      _retainedDiagnostics?.release();
    }
    if (_doc case final doc? when widget.document == null) {
      unawaited(
        doc.close().whenComplete(() {
          _rpc?.dispose();
          _retainedDiagnostics?.release();
        }),
      );
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: Listenable.merge([_doc, widget.fleet]),
    builder: (context, _) {
      final copy = AppLocalizations.of(context);
      final mobile = _doc;
      final document = mobile?.doc;
      final machine = widget.fleet.store[widget.machineId];
      final absolute = document?.path ?? widget.path;
      final path = mobileRelativePath(widget.root, absolute);
      final diagnostics = _diagnostics;
      final large = document?.readOnlyReason == ReadOnlyReason.tooLarge;
      final canEdit =
          widget.onEdit != null &&
          mobile?.connected == true &&
          document?.isAttached == true &&
          !large;
      final localLease =
          document?.leaseHolder == null || document?.leasedByMe == true;
      return Scaffold(
        appBar: AppBar(
          title: MobileTitle(editorBasename(path)),
          actions: [
            if (diagnostics != null && document?.isAttached == true)
              MobileDiagnosticsChip(
                diagnostics: diagnostics,
                path: absolute,
                onLine: _jumpToLine,
              ),
            if (canEdit && localLease)
              IconButton(
                tooltip: copy.editor_m_edit,
                onPressed: _edit,
                icon: const Icon(Icons.edit),
              ),
          ],
        ),
        body: SafeArea(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              ConnectionLine(fleet: widget.fleet, machineId: widget.machineId),
              Padding(
                padding: const EdgeInsets.symmetric(
                  horizontal: KrillSpace.mobileEdge,
                  vertical: 6,
                ),
                child: Text(path, style: KrillType.mobileMeta),
              ),
              if (document != null)
                LeaseBanner(
                  document: document,
                  localDeviceName: machine == null
                      ? null
                      : widget.fleet.store.nameOf(machine),
                  onTakeover: canEdit ? _edit : null,
                ),
              if (large) EditorBanner(copy.editor_m_too_large),
              if (mobile?.deletedOnDisk == true)
                EditorBanner(copy.editor_m_deleted_on_disk),
              Expanded(child: _body(copy, mobile)),
              if (widget.onEdit == null && document?.isAttached == true)
                EditorBanner(copy.editor_m_review_only),
            ],
          ),
        ),
      );
    },
  );

  void _diagnosticsChanged() {
    if (_diagnostics?.lastChangedPath == _doc?.doc.path && mounted) {
      setState(() {});
    }
  }

  void _jumpToLine(int line) => _code.jumpToRow(line - 1);

  Future<void> _comment(int index) async {
    final doc = _doc?.doc;
    if (doc == null) return;
    final lines = doc.controller.codeLines;
    await openLineComment(
      context,
      fleet: widget.fleet,
      origin: widget.origin,
      relative: mobileRelativePath(widget.root, doc.path),
      range: CommentRange(
        selected: index + 1,
        first: 1,
        last: lines.length,
        textAt: (line) => lines[line - 1].text,
      ),
    );
  }

  Future<void> _lineDiagnostics(int line, List<Diagnostic> diagnostics) async {
    final highlighted = diagnostics
        .where(
          (item) =>
              item.range.start.line < line && line <= item.range.end.line + 1,
        )
        .toList();
    final selected = await showMobileDiagnostics(context, highlighted);
    if (mounted && selected != null) _jumpToLine(selected);
  }

  Widget _body(AppLocalizations copy, MobileDoc? mobile) {
    final doc = mobile?.doc;
    if (!_ready) return const Center(child: CircularProgressIndicator());
    final error = switch (doc?.failure) {
      OpenFailure.binary => copy.editor_m_binary,
      OpenFailure.forbidden => copy.editor_m_forbidden,
      _ when mobile?.openError == EditorErrors.fsTooLarge =>
        copy.editor_m_cannot_open_large,
      _ when doc?.isAttached != true => copy.editor_m_file_error,
      _ => null,
    };
    if (error != null) return Center(child: Text(error));
    final cache = doc!.spanCache;
    final lines = doc.controller.codeLines;
    final diagnostics = _diagnostics?.forPath(doc.path) ?? const <Diagnostic>[];
    return ListenableBuilder(
      listenable: Listenable.merge([cache]),
      builder: (context, _) => MobileCodeView(
        controller: _code,
        itemCount: lines.length,
        maxLineNumber: lines.length,
        rowBuilder: (index) =>
            CodeRow(PatchLineKind.context, null, index + 1, lines[index].text),
        syntaxFor: (row) => cache?.line(row.newLine! - 1),
        onGutterTap: _comment,
        underlinesFor: (row) =>
            underlinesForLine(diagnostics, row.newLine! - 1, row.text),
        onDiagnosticTap: (row) => _lineDiagnostics(row.newLine!, diagnostics),
        onVisibleLines: (first, last) {
          _visibleLine = first;
          cache?.request(first - 1, last - 1);
        },
      ),
    );
  }
}

String mobileRelativePath(String root, String path) {
  final prefix = root.replaceAll('\\', '/').replaceFirst(RegExp(r'/+$'), '');
  final normalized = path.replaceAll('\\', '/');
  return normalized.startsWith('$prefix/')
      ? normalized.substring(prefix.length + 1)
      : normalized;
}
