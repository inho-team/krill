import 'package:material_ui/material_ui.dart';

import '../editor/desktop/path_links.dart';
import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../theme/tokens.dart';
import '../widgets/icon_button.dart';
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

  @override
  State<SidePanel> createState() => _SidePanelState();
}

class _SidePanelState extends State<SidePanel> {
  final _opened = <String, Future<JsonObject>>{};
  late Future<JsonObject> _root;
  Future<JsonObject>? _diff;
  String? _selection;
  bool _resizeHover = false;

  bool get _files => widget.kind == DesktopPanelKind.files;

  @override
  void initState() {
    super.initState();
    _reload();
  }

  @override
  void didUpdateWidget(SidePanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.kind != widget.kind ||
        oldWidget.space.path != widget.space.path ||
        oldWidget.space.id != widget.space.id ||
        oldWidget.refresh != widget.refresh) {
      _reload();
    }
  }

  void _reload() {
    _opened.clear();
    _diff = null;
    _selection = null;
    _root = switch (widget.kind) {
      DesktopPanelKind.files => _list(widget.space.path),
      DesktopPanelKind.changes => _changes(widget.space.path),
      DesktopPanelKind.problems => Future.value(const {}),
    };
  }

  Future<JsonObject> _list(String path) =>
      widget.call('fs.list', {'path': path});

  Future<JsonObject> _changes(String path) async {
    try {
      final status = await widget.call('git.status', {'path': path});
      final root = status['root'];
      if (mounted && widget.space.path == path && root is String) {
        widget.onGitRoot?.call(root);
      }
      return status;
    } on RpcFailure catch (error) {
      if (error.code != -32014 && error.code != -32003) rethrow;
      await _list(path);
      if (error.code == -32014) return {'entries': []};
      rethrow;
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
                  final data = snapshot.data;
                  final changes = _files
                      ? null
                      : data?['entries'] as List<dynamic>?;
                  final title = widget.kind == DesktopPanelKind.problems
                      ? l10n.editor_problems
                      : changes != null
                      ? l10n.d3_panel_changes_title(changes.length)
                      : (_files ? l10n.d1_panel_files : l10n.d1_panel_changes);
                  final noFolder = _missing(snapshot.error);
                  final branch = data?['branch'] as String? ?? widget.branch;
                  final subtitle = noFolder
                      ? l10n.d3_panel_no_folder_sub
                      : [widget.space.name, ?branch].join(' · ');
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
                        child: widget.kind == DesktopPanelKind.problems
                            ? Focus(
                                focusNode: widget.firstFocus,
                                child:
                                    widget.editorBody ??
                                    Center(
                                      child: Text(l10n.editor_problems_empty),
                                    ),
                              )
                            : _content(l10n, snapshot),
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
      return _message(_files ? l10n.d3_loading_files : l10n.d3_loading_changes);
    }
    if (snapshot.hasError) return _error(l10n, snapshot.error);
    final result = snapshot.data ?? const <String, dynamic>{};
    final entries = (result['entries'] as List<dynamic>? ?? [])
        .cast<JsonObject>();
    if (entries.isEmpty) {
      return _message(_files ? l10n.d3_empty_files : l10n.d3_empty_changes);
    }
    if (_files) return _fileTree(l10n, entries, result['truncated'] == true);
    return _changeList(l10n, entries, result['truncated'] == true);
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

  Widget _changeList(
    AppLocalizations l10n,
    List<JsonObject> entries,
    bool truncated,
  ) => Column(
    children: [
      Expanded(
        child: ListView.builder(
          padding: const EdgeInsets.all(KrillSpace.rowX),
          itemCount: entries.length + (truncated ? 1 : 0),
          itemBuilder: (context, index) {
            if (index == entries.length) {
              return _message(l10n.d3_list_truncated);
            }
            final item = entries[index];
            final file = item['path'] as String;
            final stage = (item['index'] as String? ?? '').trim();
            final work = (item['worktree'] as String? ?? '').trim();
            final mark = work.isEmpty ? stage : work;
            return _row(
              title: file,
              selected: _selection == file,
              first: index == 0,
              leading: SizedBox(
                width: KrillSizes.statusSlot,
                child: Text(mark == '?' ? 'A' : mark, style: KrillType.uiMeta),
              ),
              onTap: () => setState(() {
                _selection = file;
                if (widget.onOpenChange case final open?) {
                  open(file);
                  return;
                }
                _diff = widget.call('git.diff', {
                  'path': widget.space.path,
                  'file': file,
                  'staged': work.isEmpty && stage != '?',
                });
              }),
            );
          },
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
                    if (snapshot.hasError) return _error(l10n, snapshot.error);
                    final text = snapshot.data?['text'] as String? ?? '';
                    final note = snapshot.data?['truncated'] == true
                        ? '\n${l10n.d3_list_truncated}'
                        : '';
                    return SingleChildScrollView(
                      padding: const EdgeInsets.all(KrillSpace.rowX),
                      child: SelectableText(
                        '$text$note',
                        style: KrillType.terminal.copyWith(
                          fontSize: KrillType.uiMeta.fontSize,
                        ),
                      ),
                    );
                  },
                ),
              ),
            ],
          ),
        ),
    ],
  );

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
