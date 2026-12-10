import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../desktop/sheet.dart';
import '../../l10n/app_localizations.dart';
import '../../model/machine_state.dart';
import '../../model/protocol.dart';
import '../../scm/git_log_view.dart';
import '../../scm/scm_model.dart';
import '../comments.dart';
import '../intel/intel_document.dart';
import 'comment_composer.dart';
import 'blame_column.dart';
import 'history_panel.dart';
import 'open_editor.dart';
import 'intel/desktop_intel_session.dart';
import 'intel/lsp_status_bar.dart';
import '../rpc.dart';
import 'gutter.dart';
import '../../theme/tokens.dart';
import '../document.dart';
import '../git_gutter.dart';
import 'hunk_popup.dart';
import '../protocol.dart';
import 'diff_view.dart';
import 'editor_tabs.dart';
import 'editor_view.dart';

class EditorTabView extends StatefulWidget {
  const EditorTabView({
    super.key,
    required this.tab,
    required this.onClose,
    this.onSave,
    this.onCompareDisk,
    this.machine,
    this.space,
    this.gitRoot,
    this.onCommentFeedback,
    this.commentTargetBySpace,
    this.onStage,
    this.onGitLogConflict,
  });

  final EditorTab tab;
  final VoidCallback onClose;
  final VoidCallback? onSave, onCompareDisk;
  final MachineState? machine;
  final Space? space;
  final String? gitRoot;
  final ValueChanged<CommentSendResult>? onCommentFeedback;
  final Map<String, int>? commentTargetBySpace;
  final VoidCallback? onStage, onGitLogConflict;

  @override
  State<EditorTabView> createState() => _EditorTabViewState();
}

class _EditorTabViewState extends State<EditorTabView> {
  EditorTab get tab => widget.tab;
  VoidCallback get onClose => widget.onClose;
  VoidCallback? get onSave => widget.onSave;
  Future<String>? _base;
  String? _basePath;
  final _diffGutter = GutterModel();
  final _fileGutter = GutterModel();
  GitGutter? _git;
  int? _blameVersion;
  EditorDocument? _blameDoc;
  EditorDocument? _historyDoc;
  Future<String>? _historyBase;
  Object? _historyIdentity;
  ScmModel? _logScm;

  void _watchBlame(EditorDocument doc) {
    if (_blameDoc == doc) return;
    _blameDoc?.removeListener(_refreshBlame);
    _blameDoc = doc;
    _blameVersion = null;
    doc.addListener(_refreshBlame);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) _refreshBlame();
    });
  }

  void _refreshBlame() {
    final doc = _blameDoc;
    if (!mounted || doc == null) return;
    if (!tab.showBlame || doc.dirty) {
      _blameVersion = null;
      _fileGutter.columns.removeWhere((column) => column.id == 'blame');
      _fileGutter.refresh();
      return;
    }
    if (doc.version == _blameVersion) return;
    _blameVersion = doc.version;
    unawaited(_loadBlame(doc, doc.version));
  }

  Future<void> _loadBlame(EditorDocument doc, int version) async {
    try {
      final data = await doc.rpc.call('git.blame', {'path': doc.path});
      if (!mounted ||
          !tab.showBlame ||
          doc.dirty ||
          doc.version != version ||
          !identical(doc, _blameDoc)) {
        return;
      }
      final lines = (data['lines'] as List)
          .cast<Map<String, dynamic>>()
          .map(BlameLine.fromJson)
          .toList();
      _fileGutter.columns.removeWhere((column) => column.id == 'blame');
      _fileGutter.columns.add(blameColumn(groupBlameLines(lines)));
      _fileGutter.refresh();
    } catch (_) {
      if (mounted) widget.onCommentFeedback?.call(CommentSendResult.failed);
    }
  }

  Future<void> _showHistory(EditorDocument doc) async {
    final scope = EditorTabsScope.maybeOf(context);
    if (scope?.spaceId == null || scope?.tabs == null) return;
    final commit = await showDialog<FileCommit>(
      context: context,
      builder: (context) => HistoryPanel(doc: doc),
    );
    if (!mounted || commit == null) return;
    await scope!.tabs!.open(
      scope.spaceId!,
      HistoryTab(doc.path, commit.commit),
    );
  }

  Widget _history(HistoryTab kind) {
    final machine = widget.machine;
    if (machine == null) return const SizedBox.shrink();
    if (_historyIdentity != kind.identity) {
      _historyIdentity = kind.identity;
      final previous = _historyDoc;
      if (previous != null) scheduleMicrotask(previous.dispose);
      final revision = _historyDoc = EditorDocument(
        path: kind.path,
        rpc: MachineEditorRpc(machine),
        autoLease: false,
      );
      _historyBase = _loadHistory(revision, kind.commit);
    }
    return FutureBuilder<String>(
      future: _historyBase,
      builder: (context, snapshot) {
        final l10n = AppLocalizations.of(context);
        if (snapshot.hasError) {
          return Center(child: Text(l10n.d1_operation_failed));
        }
        final left = snapshot.data;
        if (left == null) {
          return const Center(child: CircularProgressIndicator());
        }
        return Column(
          children: [
            _modes(l10n),
            Expanded(
              child: DiffView(
                right: _historyDoc!,
                base: left,
                mode: tab.mode,
                readOnly: true,
                onClose: onClose,
              ),
            ),
          ],
        );
      },
    );
  }

  Future<String> _loadHistory(EditorDocument doc, String commit) async {
    final parts = await Future.wait([
      gitShow(doc, '$commit^', missingAsEmpty: true),
      gitShow(doc, commit),
    ]);
    if (mounted && identical(doc, _historyDoc)) {
      doc.initializeSnapshot(parts[1]);
    }
    return parts[0];
  }

  GutterModel _fileMarks(EditorDocument doc) {
    _watchBlame(doc);
    if (_git?.doc != doc) {
      _git?.dispose();
      final git = _git = GitGutter(doc, _fileGutter);
      _fileGutter.onMarkTap = (line) => unawaited(_showHunk(git, line));
      unawaited(git.start());
    }
    return _fileGutter;
  }

  Future<void> _showHunk(GitGutter git, int line) async {
    final hunk = git.hunkAt(line);
    if (hunk == null) return;
    var root = widget.gitRoot;
    if (root == null) {
      try {
        root =
            (await git.doc.rpc.call('git.status', {
                  'path': widget.space?.path ?? git.doc.path,
                }))['root']
                as String?;
      } catch (_) {
        if (mounted) widget.onCommentFeedback?.call(CommentSendResult.failed);
        return;
      }
    }
    if (!mounted || root == null) return;
    final staged = await showDialog<bool>(
      context: context,
      builder: (context) =>
          HunkPopup(git: git, hunk: hunk, line: line, root: root!),
    );
    if (mounted && staged == true) widget.onStage?.call();
  }

  bool _sendingComments = false;

  @override
  void initState() {
    super.initState();
    _initLogScm();
    _diffGutter.onAddComment = _commentAt;
    if (tab.kind is DiffTab) tab.drafts.addListener(_draftsChanged);
    if (tab.kind is DiffTab) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _draftsChanged());
    }
  }

  void _initLogScm() {
    final machine = widget.machine;
    final kind = tab.kind;
    if (machine != null && kind is GitLogTab) {
      _logScm = ScmModel(
        call: machine.call,
        raw: machine.rawEvents,
        path: kind.path,
        reconnected: machine.reconnected,
      );
    }
  }

  @override
  void didUpdateWidget(covariant EditorTabView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.machine != widget.machine || oldWidget.tab != tab) {
      _logScm?.dispose();
      _logScm = null;
      _initLogScm();
    }
  }

  @override
  void dispose() {
    _logScm?.dispose();
    if (tab.kind is DiffTab) tab.drafts.removeListener(_draftsChanged);
    _diffGutter.dispose();
    _git?.dispose();
    _fileGutter.dispose();
    _blameDoc?.removeListener(_refreshBlame);
    _historyDoc?.dispose();
    super.dispose();
  }

  void _draftsChanged() {
    if (!mounted) return;
    _diffGutter.commentLines = {
      for (final note in tab.drafts.items)
        for (var line = note.startLine - 1; line < note.endLine; line++) line,
    };
    _diffGutter.refresh();
    setState(() {});
  }

  void _commentAt(int line) {
    final doc = tab.doc;
    if (doc == null) return;
    final selection = doc.controller.selection;
    final start = doc.docLineOf(selection.startIndex);
    final end = doc.docLineOf(selection.endIndex);
    if (!selection.isCollapsed && line >= start && line <= end) {
      unawaited(_addComment(start, end));
    } else {
      unawaited(_addComment(line, line));
    }
  }

  Future<void> _addComment(int start, int end) async {
    final root = (widget.gitRoot ?? widget.space?.path)?.replaceAll('\\', '/');
    if (root == null) return;
    final base = root.replaceFirst(RegExp(r'/+$'), '');
    final path = tab.kind.path.replaceAll('\\', '/');
    if (!path.startsWith('$base/')) return;
    final body = await composeLineComment(context);
    if (!mounted || body == null) return;
    tab.drafts.add(
      LineComment(path.substring(base.length + 1), start + 1, end + 1, body),
    );
  }

  Future<void> _sendComments() async {
    final state = widget.machine;
    final space = widget.space;
    if (_sendingComments || state == null || space == null) return;
    final targets = agentTargets(state.layout, state.terms, space.id);
    if (targets.isEmpty) {
      widget.onCommentFeedback?.call(CommentSendResult.targetGone);
      return;
    }
    final target = await chooseCommentTarget(
      context,
      targets,
      widget.commentTargetBySpace?[space.id],
    );
    if (!mounted || target == null) return;
    if (!agentTargets(
      state.layout,
      state.terms,
      space.id,
    ).any((term) => term.id == target)) {
      widget.onCommentFeedback?.call(CommentSendResult.targetGone);
      return;
    }
    widget.commentTargetBySpace?[space.id] = target;
    setState(() => _sendingComments = true);
    try {
      final result = await sendLineComments(tab.drafts, target, state.call);
      if (mounted) widget.onCommentFeedback?.call(result);
    } finally {
      if (mounted) setState(() => _sendingComments = false);
    }
  }

  Future<String> _loadBase(EditorDocument doc) async {
    try {
      return (await doc.rpc.call('git.show', {
            'path': doc.path,
            'commit': 'HEAD',
          }))['text']
          as String;
    } catch (error) {
      if (EditorErrors.code(error) == EditorErrors.notFound) return '';
      rethrow;
    }
  }

  Widget _diff(EditorLeaf leaf) {
    final doc = tab.doc!;
    if (_basePath != doc.path) {
      _basePath = doc.path;
      _base = _loadBase(doc);
    }
    return FutureBuilder<String>(
      future: _base,
      builder: (context, snapshot) {
        final l10n = AppLocalizations.of(context);
        if (snapshot.hasError) {
          return Center(child: Text(l10n.d1_operation_failed));
        }
        final base = snapshot.data;
        if (base == null) {
          return const Center(child: CircularProgressIndicator());
        }
        return DiffView(
          right: doc,
          base: base,
          mode: tab.mode,
          onSave: onSave,
          onCompareDisk: widget.onCompareDisk,
          onComment: _addComment,
          gutter: _diffGutter,
          rightEditorKey: leaf.editorKey,
          onClose: onClose,
        );
      },
    );
  }

  Widget _modes(AppLocalizations l10n) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      if (tab.kind is DiffTab && tab.drafts.items.isNotEmpty)
        TextButton(
          onPressed: _sendingComments ? null : _sendComments,
          child: Text(l10n.comment_send(tab.drafts.items.length)),
        ),
      for (final mode in DiffMode.values)
        TextButton(
          style: TextButton.styleFrom(
            backgroundColor: mode == tab.mode
                ? KrillColors.overlaySelected
                : Colors.transparent,
          ),
          onPressed: () => setState(() => tab.mode = mode),
          child: Text(
            mode == DiffMode.sideBySide
                ? l10n.diff_side_by_side
                : l10n.diff_inline,
          ),
        ),
    ],
  );

  @override
  Widget build(BuildContext context) {
    if (tab.kind case final GitLogTab log) {
      final machine = widget.machine;
      if (machine == null) return const SizedBox.shrink();
      return GitLogView(
        key: ObjectKey(_logScm),
        call: machine.call,
        raw: machine.rawEvents,
        path: log.path,
        model: _logScm,
        onConflict: widget.onGitLogConflict,
      );
    }
    if (tab.kind case final HistoryTab history) return _history(history);
    if (tab.doc == null) {
      return const Center(child: CircularProgressIndicator());
    }
    final intel = EditorTabsScope.watchIntelligence(context);
    final doc = tab.doc!;
    final analysis = intel == null || doc.failure != null
        ? null
        : EditorDocumentIntel(doc, intel.bridge);
    final lang = analysis?.lang;
    return ColoredBox(
      color: KrillColors.surfaceSheet,
      child: Column(
        children: [
          if (intel != null && lang != null)
            LspInstallBanner(
              status: intel.status,
              lang: lang,
              dismissed: DesktopIntelSession.dismissedInstallLanguages,
              onDismiss: () => setState(
                () => DesktopIntelSession.dismissedInstallLanguages.add(lang),
              ),
            ),
          if (tab.kind is DiffTab)
            Align(
              alignment: Alignment.centerRight,
              child: _modes(AppLocalizations.of(context)),
            ),
          if (tab.kind is FileTab)
            Align(
              alignment: Alignment.centerRight,
              child: Wrap(
                children: [
                  if (tab.showBlame && tab.doc!.dirty)
                    Text(
                      AppLocalizations.of(context).editor_blame_after_save,
                      style: KrillType.uiMeta,
                    ),
                  TextButton(
                    onPressed: () {
                      setState(() => tab.showBlame = !tab.showBlame);
                      _refreshBlame();
                    },
                    child: Text(AppLocalizations.of(context).blame_toggle),
                  ),
                  TextButton(
                    onPressed: () => unawaited(_showHistory(tab.doc!)),
                    child: Text(AppLocalizations.of(context).history_title),
                  ),
                ],
              ),
            ),
          if (onSave != null)
            Align(
              alignment: Alignment.centerRight,
              child: TextButton(
                onPressed: tab.doc!.readOnly ? null : onSave,
                child: Text(AppLocalizations.of(context).editor_save),
              ),
            ),
          Expanded(child: _view(tab.root)),
          if (intel != null && analysis != null && lang != null)
            ValueListenableBuilder(
              valueListenable: intel.inlayEnabled,
              builder: (context, inlayEnabled, child) => LspStatusBar(
                status: intel.status,
                diagnostics: intel.diagnostics,
                doc: analysis,
                cursor: doc.controller,
                onProblems: intel.onProblems,
                inlayEnabled: inlayEnabled,
                onToggleInlays: intel.toggleInlays,
              ),
            ),
        ],
      ),
    );
  }

  Node _sheetNode(EditorSplit split) => switch (split) {
    EditorLeaf() => const PaneNode(null),
    EditorBranch() => SplitNode(
      dir: split.direction,
      ratio: split.ratio,
      a: _sheetNode(split.first),
      b: _sheetNode(split.second),
    ),
  };

  EditorSplit _splitAt(EditorSplit split, List<int> path) {
    for (final branch in path) {
      final splitBranch = split as EditorBranch;
      split = branch == 0 ? splitBranch.first : splitBranch.second;
    }
    return split;
  }

  Widget _view(EditorSplit split) => switch (split) {
    EditorLeaf leaf when tab.kind is DiffTab => _diff(leaf),
    EditorLeaf leaf => EditorView(
      key: ObjectKey(leaf),
      editorKey: leaf.editorKey,
      doc: tab.doc!,
      gutter: _fileMarks(tab.doc!),
      revealLine: tab.line,
      revealCharacter: tab.character,
      revealTick: tab.reveal,
      onClose: onClose,
      onSave: onSave,
      onCompareDisk: widget.onCompareDisk,
    ),
    EditorBranch() => Sheet(
      root: _sheetNode(split),
      paneBuilder: (_, path) => _view(_splitAt(split, path)),
      onRatioChanged: (path, ratio) {
        if (_splitAt(split, path) case final EditorBranch branch) {
          setState(() => branch.ratio = ratio);
        }
      },
    ),
  };
}
