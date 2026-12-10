import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../model/machine_state.dart';
import '../../model/protocol.dart';
import '../comments.dart';
import 'comment_composer.dart';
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
  });

  final EditorTab tab;
  final VoidCallback onClose;
  final VoidCallback? onSave, onCompareDisk;
  final MachineState? machine;
  final Space? space;
  final String? gitRoot;
  final ValueChanged<CommentSendResult>? onCommentFeedback;
  final Map<String, int>? commentTargetBySpace;
  final VoidCallback? onStage;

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

  GutterModel _fileMarks(EditorDocument doc) {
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
    _diffGutter.onAddComment = _commentAt;
    if (tab.kind is DiffTab) tab.drafts.addListener(_draftsChanged);
    if (tab.kind is DiffTab) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _draftsChanged());
    }
  }

  @override
  void dispose() {
    if (tab.kind is DiffTab) tab.drafts.removeListener(_draftsChanged);
    _diffGutter.dispose();
    _git?.dispose();
    _fileGutter.dispose();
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

  Widget _diff() {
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
    if (tab.doc == null) {
      return const Center(child: CircularProgressIndicator());
    }
    return ColoredBox(
      color: KrillColors.surfaceSheet,
      child: Column(
        children: [
          if (tab.kind is DiffTab)
            Align(
              alignment: Alignment.centerRight,
              child: _modes(AppLocalizations.of(context)),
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
        ],
      ),
    );
  }

  Widget _view(EditorSplit split) => switch (split) {
    EditorLeaf() when tab.kind is DiffTab => _diff(),
    EditorLeaf() => EditorView(
      key: ObjectKey(split),
      doc: tab.doc!,
      gutter: _fileMarks(tab.doc!),
      revealLine: tab.line,
      revealCharacter: tab.character,
      revealTick: tab.reveal,
      onClose: onClose,
      onSave: onSave,
      onCompareDisk: widget.onCompareDisk,
    ),
    EditorBranch() => Flex(
      direction: split.direction == SplitDir.row
          ? Axis.horizontal
          : Axis.vertical,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Expanded(child: _view(split.first)),
        Expanded(child: _view(split.second)),
      ],
    ),
  };
}
