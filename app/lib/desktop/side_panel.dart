import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../editor/desktop/path_links.dart';
import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../scm/scm_model.dart';
import '../scm/scm_panel.dart';
import '../theme/tokens.dart';
import '../widgets/icon_button.dart';
import '../widgets/patch_view.dart';
import 'tab_row.dart';

class SidePanel extends StatefulWidget {
  const SidePanel({
    super.key,
    required this.kind,
    required this.space,
    required this.call,
    required this.onClose,
    this.branch,
    this.onResize,
    this.firstFocus,
    this.refresh = 0,
    this.onOpenFile,
    this.onOpenChange,
    this.onGitRoot,
    this.onOpenLog,
    this.onScmNotice,
    this.rawEvents = const Stream<JsonObject>.empty(),
    this.reconnected = const Stream<void>.empty(),
    this.editorBody,
  });

  final DesktopPanelKind kind;
  final Space space;
  final JsonRpc call;
  final VoidCallback onClose;
  final ValueChanged<double>? onResize;
  final String? branch;
  final FocusNode? firstFocus;
  final int refresh;
  final ValueChanged<String>? onOpenFile, onOpenChange, onGitRoot;
  final Widget? editorBody;
  final VoidCallback? onOpenLog;
  final ValueChanged<ScmNotice>? onScmNotice;
  final Stream<JsonObject> rawEvents;
  final Stream<void> reconnected;

  @override
  State<SidePanel> createState() => _SidePanelState();
}

class _SidePanelState extends State<SidePanel> {
  final _opened = <String, Future<JsonObject>>{};
  late Future<JsonObject> _root;
  Future<JsonObject>? _diff;
  String? _selection;
  bool _resizeHover = false;
  ScmModel? _scm;
  StreamSubscription<ScmNotice>? _scmNotices;
  Object? _scmStatusError;
  bool _noRepo = false;
  Object? _scmOwner;
  int _scmStatusGeneration = 0;

  bool get _files => widget.kind == DesktopPanelKind.files;

  @override
  void initState() {
    super.initState();
    _openBody();
  }

  @override
  void didUpdateWidget(SidePanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.kind != widget.kind ||
        oldWidget.space.path != widget.space.path ||
        oldWidget.space.id != widget.space.id ||
        oldWidget.rawEvents != widget.rawEvents ||
        oldWidget.reconnected != widget.reconnected) {
      _disposeScm();
      _openBody();
    } else if (oldWidget.refresh != widget.refresh) {
      if (_scm case final scm?) {
        unawaited(scm.reload());
      } else if (_files) {
        _openBody();
      }
    }
  }

  void _openBody() {
    _opened.clear();
    _diff = null;
    _selection = null;
    _scmStatusError = null;
    _noRepo = false;
    _root = _files ? _list(widget.space.path) : Future.value(const {});
    if (widget.kind != DesktopPanelKind.changes) return;

    final owner = _scmOwner = Object();
    final scm = ScmModel(
      call: (method, params) => _scmCall(method, params, owner),
      raw: widget.rawEvents,
      reconnected: widget.reconnected,
      path: widget.space.path,
    );
    _scm = scm;
    _scmNotices = scm.notices.listen((notice) {
      if (!mounted || _scm != scm || _noRepo) return;
      if (notice is ScmFailed && identical(notice.error, _scmStatusError)) {
        return;
      }
      widget.onScmNotice?.call(notice);
    });
  }

  void _disposeScm() {
    unawaited(_scmNotices?.cancel());
    _scmNotices = null;
    _scm?.dispose();
    _scm = null;
    _scmOwner = null;
  }

  @override
  void dispose() {
    _disposeScm();
    super.dispose();
  }

  Future<JsonObject> _list(String path) =>
      widget.call('fs.list', {'path': path});

  Future<JsonObject> _scmCall(
    String method,
    JsonObject params,
    Object owner,
  ) async {
    if (method != 'git.status') return widget.call(method, params);
    final call = widget.call;
    final generation = ++_scmStatusGeneration;
    bool current() =>
        mounted && _scmOwner == owner && generation == _scmStatusGeneration;
    try {
      final status = await call(method, params);
      if (current()) {
        if (status['root'] case final String root) widget.onGitRoot?.call(root);
        if (_scmStatusError != null || _noRepo) {
          setState(() {
            _scmStatusError = null;
            _noRepo = false;
          });
        }
      }
      return status;
    } catch (error) {
      var displayError = error;
      var noRepo = false;
      if (error is RpcFailure &&
          (error.code == -32014 || error.code == -32003)) {
        try {
          await call('fs.list', params);
          noRepo = error.code == -32014;
        } catch (fallbackError) {
          displayError = fallbackError;
        }
      }
      if (current()) {
        setState(() {
          _noRepo = noRepo;
          _scmStatusError = noRepo ? null : displayError;
        });
      }
      throw displayError;
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return Material(
      color: KrillColors.surfaceChrome,
      child: Stack(
        children: [
          Positioned.fill(
            child: DecoratedBox(
              decoration: const BoxDecoration(
                border: Border(
                  left: BorderSide(color: KrillColors.borderDefault),
                ),
              ),
              child: FutureBuilder<JsonObject>(
                future: _root,
                builder: (context, snapshot) {
                  final title = widget.kind.presentation(l10n).$2;
                  final noFolder = _missing(_scmStatusError ?? snapshot.error);
                  final subtitle = noFolder
                      ? l10n.d3_panel_no_folder_sub
                      : [
                          widget.space.name,
                          if (_files) ?widget.branch,
                        ].join(' · ');
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      SizedBox(
                        height: KrillSizes.rowMenu,
                        child: Padding(
                          padding: const EdgeInsets.only(left: KrillSpace.rowX),
                          child: Row(
                            spacing: KrillSpace.rowGap,
                            children: [
                              Text(title, style: KrillType.uiLabel),
                              Expanded(
                                child: Text(
                                  subtitle,
                                  overflow: TextOverflow.ellipsis,
                                  maxLines: 1,
                                  style: KrillType.uiMeta,
                                ),
                              ),
                              KrillIconButton(
                                icon: Icons.close,
                                label: l10n.d3_panel_close,
                                onPressed: widget.onClose,
                              ),
                            ],
                          ),
                        ),
                      ),
                      const Divider(height: KrillSizes.border),
                      Expanded(
                        child: widget.kind.isEditorPanel
                            ? Focus(
                                focusNode: widget.firstFocus,
                                child:
                                    widget.editorBody ??
                                    Center(
                                      child: Text(l10n.editor_problems_empty),
                                    ),
                              )
                            : _files
                            ? _content(l10n, snapshot)
                            : _sourceControl(l10n),
                      ),
                    ],
                  );
                },
              ),
            ),
          ),
          if (widget.onResize != null)
            Positioned(
              left: 0,
              top: 0,
              bottom: 0,
              width: KrillSpace.paneGap,
              child: MouseRegion(
                cursor: SystemMouseCursors.resizeColumn,
                onEnter: (_) => setState(() => _resizeHover = true),
                onExit: (_) => setState(() => _resizeHover = false),
                child: GestureDetector(
                  behavior: HitTestBehavior.translucent,
                  onHorizontalDragUpdate: (event) =>
                      widget.onResize?.call(-event.delta.dx),
                  child: Align(
                    alignment: Alignment.centerLeft,
                    child: SizedBox(
                      width: KrillSizes.border,
                      height: double.infinity,
                      child: ColoredBox(
                        color: _resizeHover
                            ? KrillColors.accentBase
                            : Colors.transparent,
                      ),
                    ),
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }

  Widget _content(AppLocalizations l10n, AsyncSnapshot<JsonObject> snapshot) {
    if (snapshot.connectionState != ConnectionState.done) {
      return _message(l10n.d3_loading_files);
    }
    if (snapshot.hasError) return _error(l10n, snapshot.error);
    final result = snapshot.data ?? const <String, dynamic>{};
    final entries = (result['entries'] as List<dynamic>? ?? [])
        .cast<JsonObject>();
    if (entries.isEmpty) {
      return _message(l10n.d3_empty_files);
    }
    return _fileTree(l10n, entries, result['truncated'] == true);
  }

  Widget _fileTree(
    AppLocalizations l10n,
    List<JsonObject> entries,
    bool truncated,
  ) => ListView.builder(
    padding: const EdgeInsets.all(KrillSpace.rowX),
    itemCount: entries.length + (truncated ? 1 : 0),
    itemBuilder: (context, index) => index == entries.length
        ? _message(l10n.d3_list_truncated)
        : _file(widget.space.path, entries[index], 0, first: index == 0),
  );

  Widget _file(
    String parent,
    JsonObject item,
    int depth, {
    bool first = false,
  }) {
    final name = item['name'] as String;
    final dir = item['dir'] == true;
    final path = resolveEditorPath(parent, name);
    final children = _opened[path];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _row(
          title: name,
          selected: _selection == path,
          first: first,
          leftIndent: depth * KrillSpace.fileIndent,
          leading: Icon(
            dir
                ? (children == null ? Icons.chevron_right : Icons.expand_more)
                : Icons.insert_drive_file_outlined,
            size: KrillSizes.icon,
            color: KrillColors.textMuted,
          ),
          onTap: () => setState(() {
            _selection = path;
            if (!dir) widget.onOpenFile?.call(path);
            if (dir) {
              if (children == null) {
                _opened[path] = _list(path);
              } else {
                _opened.removeWhere(
                  (entry, _) => entry == path || entry.startsWith('$path/'),
                );
              }
            }
          }),
        ),
        if (children != null)
          FutureBuilder<JsonObject>(
            future: children,
            builder: (context, snapshot) {
              final l10n = AppLocalizations.of(context);
              return Padding(
                padding: const EdgeInsets.only(left: KrillSpace.rowX),
                child: switch (snapshot) {
                  AsyncSnapshot(
                    connectionState: ConnectionState.done,
                    hasError: true,
                  ) =>
                    _error(l10n, snapshot.error),
                  AsyncSnapshot(
                    connectionState: ConnectionState.done,
                    data: final JsonObject data,
                  ) =>
                    Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (final child
                            in (data['entries'] as List<dynamic>? ?? [])
                                .cast<JsonObject>())
                          _file(path, child, depth + 1),
                        if (data['truncated'] == true)
                          _message(l10n.d3_list_truncated),
                        if ((data['entries'] as List<dynamic>? ?? []).isEmpty)
                          _message(l10n.d3_empty_files),
                      ],
                    ),
                  _ => _message(l10n.d3_loading_files),
                },
              );
            },
          ),
      ],
    );
  }

  Widget _sourceControl(AppLocalizations l10n) {
    if (_noRepo) return _message(l10n.d3_empty_changes);
    if (_scmStatusError != null) return _error(l10n, _scmStatusError);
    final scm = _scm!;
    return Column(
      children: [
        Expanded(
          child: Focus(
            focusNode: widget.firstFocus,
            child: ScmPanel(
              key: ObjectKey(scm),
              model: scm,
              onOpenLog: widget.onOpenLog,
              onOpenFile:
                  widget.onOpenChange ??
                  (file) {
                    final entries = (scm.status?['entries'] as List)
                        .cast<JsonObject>();
                    final entry = entries
                        .where((entry) => entry['path'] == file)
                        .firstOrNull;
                    final work = entry?['worktree'];
                    setState(() {
                      _selection = file;
                      _diff = widget.call('git.diff', {
                        'path': widget.space.path,
                        'file': file,
                        'staged':
                            (work == '.' || work == ' ') &&
                            entry?['index'] != '?',
                      });
                    });
                  },
            ),
          ),
        ),
        if (_diff case final Future<JsonObject> diff)
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Divider(height: KrillSizes.border),
                SizedBox(
                  height: KrillSizes.rowMenu,
                  child: Row(
                    children: [
                      Expanded(
                        child: Padding(
                          padding: const EdgeInsets.only(left: KrillSpace.rowX),
                          child: Text(
                            _selection ?? '',
                            style: KrillType.uiMeta,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ),
                      KrillIconButton(
                        icon: Icons.close,
                        label: l10n.common_close,
                        onPressed: () => setState(() => _diff = null),
                      ),
                    ],
                  ),
                ),
                Expanded(
                  child: FutureBuilder<JsonObject>(
                    future: diff,
                    builder: (context, snapshot) {
                      if (snapshot.connectionState != ConnectionState.done) {
                        return _message(l10n.d3_loading_changes);
                      }
                      if (snapshot.hasError) {
                        return _error(l10n, snapshot.error);
                      }
                      return PatchView(
                        patch: snapshot.data?['text'] as String? ?? '',
                        truncated: snapshot.data?['truncated'] == true,
                      );
                    },
                  ),
                ),
              ],
            ),
          ),
      ],
    );
  }

  Widget _row({
    required String title,
    required bool selected,
    required bool first,
    required Widget leading,
    required VoidCallback onTap,
    double leftIndent = 0,
  }) => Ink(
    decoration: BoxDecoration(
      color: selected ? KrillColors.overlaySelected : Colors.transparent,
      borderRadius: const BorderRadius.all(Radius.circular(KrillRadius.row)),
    ),
    child: InkWell(
      onTap: onTap,
      focusNode: first ? widget.firstFocus : null,
      borderRadius: const BorderRadius.all(Radius.circular(KrillRadius.row)),
      child: SizedBox(
        height: KrillSizes.rowList,
        child: Padding(
          padding: EdgeInsets.only(
            left: KrillSpace.rowX + leftIndent,
            right: KrillSpace.rowX,
          ),
          child: Row(
            spacing: KrillSpace.rowGap,
            children: [
              leading,
              Expanded(
                child: Text(
                  title,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: KrillType.uiBody,
                ),
              ),
            ],
          ),
        ),
      ),
    ),
  );

  Widget _message(String text) => Align(
    alignment: Alignment.topLeft,
    child: Padding(
      padding: const EdgeInsets.all(KrillSpace.rowX),
      child: Text(text, style: KrillType.uiMeta),
    ),
  );

  Widget _error(AppLocalizations l10n, Object? error) => Padding(
    padding: const EdgeInsets.all(KrillSpace.rowX),
    child: Row(
      spacing: KrillSpace.rowGap,
      children: [
        const Icon(
          Icons.cancel_outlined,
          color: KrillColors.feedbackError,
          size: KrillSizes.icon,
        ),
        Expanded(
          child: Text(
            _missing(error)
                ? l10n.d3_error_no_folder
                : l10n.d1_operation_failed,
            style: KrillType.uiLabel.copyWith(color: KrillColors.feedbackError),
          ),
        ),
      ],
    ),
  );

  bool _missing(Object? error) => error is RpcFailure && error.code == -32016;
}
