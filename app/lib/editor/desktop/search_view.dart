import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../model/protocol.dart';
import '../../theme/tokens.dart';
import '../document.dart';
import '../intel/edit_applier.dart';
import '../intel/intel_bridge.dart';
import '../intel/intel_document.dart';
import '../protocol.dart';
import '../search/replace_planner.dart';
import '../search/search_model.dart';
import 'intel/edit_preview.dart';

class SearchView extends StatefulWidget {
  const SearchView({
    super.key,
    required this.root,
    required this.call,
    required this.events,
    required this.bridge,
    required this.applier,
    required this.openDoc,
    required this.onOpen,
    this.initialQuery = '',
    this.online = true,
  });
  final String root, initialQuery;
  final bool online;
  final JsonRpc call;
  final Stream<JsonObject> events;
  final IntelBridge bridge;
  final EditApplier applier;
  final IntelDocument? Function(String path) openDoc;
  final void Function(String path, Pos at) onOpen;

  @override
  State<SearchView> createState() => _SearchViewState();
}

class _SearchViewState extends State<SearchView> {
  late final SearchModel _model;
  late final TextEditingController _query;
  final _replacement = TextEditingController();
  final _include = TextEditingController();
  final _exclude = TextEditingController();
  bool _regex = false, _case = false, _word = false, _replace = false;
  EditCancellation? _cancellation;
  bool _working = false;

  @override
  void initState() {
    super.initState();
    _model = SearchModel(
      root: widget.root,
      call: widget.call,
      events: widget.events,
      newKey: nextEditKey,
    );
    _query = TextEditingController(text: widget.initialQuery);
    if (widget.initialQuery.isNotEmpty) _update();
  }

  @override
  void didUpdateWidget(SearchView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.online == widget.online) return;
    if (widget.online) {
      _update();
    } else {
      _cancellation?.cancel();
      _model.cancel();
    }
  }

  List<String> _globs(String text) => text
      .split(',')
      .map((part) => part.trim())
      .where((part) => part.isNotEmpty)
      .toList();

  void _update() {
    _cancellation?.cancel();
    if (!widget.online) return;
    _model.update(
      SearchQuery(
        _query.text,
        regex: _regex,
        caseSensitive: _case,
        word: _word,
        include: _globs(_include.text),
        exclude: _globs(_exclude.text),
      ),
    );
  }

  Future<({String text, String hash})> _read(String path) async {
    final file = await widget.call('fs.read', {'path': path});
    final text = file['text'] as String?;
    if (text == null) throw const RpcFailure(-1, EditorErrors.fsBinary);
    if (file['read_only'] == true) {
      throw const RpcFailure(-1, EditorErrors.fsTooLarge);
    }
    return (text: text, hash: file['hash'] as String);
  }

  Future<void> _replaceMatches({String? file}) async {
    final query = _model.lastQuery;
    final hits = file == null
        ? Map.of(_model.byFile)
        : {file: ?_model.byFile[file]};
    if (_working ||
        !widget.online ||
        _model.running ||
        query == null ||
        hits.isEmpty) {
      return;
    }
    final l10n = AppLocalizations.of(context);
    final label = !_model.complete
        ? l10n.editor_search_replace_shown
        : file == null
        ? l10n.editor_search_replace_all
        : l10n.editor_search_replace_file;
    final cancellation = _cancellation = EditCancellation();
    setState(() => _working = true);
    try {
      final plan = await planReplace(
        q: query,
        replacement: _replacement.text,
        hits: hits,
        bridge: widget.bridge,
        read: _read,
        openDoc: widget.openDoc,
        isCancelled: () => cancellation.cancelled,
      );
      if (!mounted || cancellation.cancelled) return;
      if (plan.invalid) {
        ScaffoldMessenger.maybeOf(context)?.showSnackBar(
          SnackBar(content: Text(l10n.editor_search_regex_error)),
        );
        return;
      }
      final outcome = await widget.applier.applySteps(
        plan.steps,
        before: plan.before,
        skipped: plan.skipped,
        cancellation: cancellation,
        label: label,
      );
      if (!mounted || cancellation.cancelled) return;
      if (outcome is EditApplied) {
        _update();
      } else if (outcome is EditConflicts) {
        await showDialog<void>(
          context: context,
          animationStyle: AnimationStyle.noAnimation,
          builder: (_) => ConflictsDialog(
            issues: outcome.issues,
            onRecompute: () {
              WidgetsBinding.instance.addPostFrameCallback((_) {
                if (mounted) unawaited(_replaceMatches(file: file));
              });
            },
          ),
        );
      }
    } finally {
      if (_cancellation == cancellation) _cancellation = null;
      cancellation.dispose();
      if (mounted) setState(() => _working = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return ListenableBuilder(
      listenable: _model,
      builder: (context, child) {
        final groups = _model.byFile.entries.toList();
        final canReplace =
            _replace &&
            widget.online &&
            !_working &&
            !_model.running &&
            groups.isNotEmpty;
        final error = switch (_model.error) {
          EditorErrors.searchTooMany => l10n.editor_search_busy,
          'invalid_params' when _regex => l10n.editor_search_regex_error,
          null => null,
          _ => l10n.d1_operation_failed,
        };
        return Padding(
          padding: const EdgeInsets.all(KrillSpace.rowX),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: KrillSpace.rowGap,
            children: [
              TextField(
                controller: _query,
                autofocus: true,
                onChanged: (_) => _update(),
                decoration: InputDecoration(labelText: l10n.editor_search),
              ),
              Wrap(
                spacing: KrillSpace.rowGap,
                children: [
                  _filter(
                    '.*',
                    l10n.editor_search_regex,
                    _regex,
                    (v) => _regex = v,
                  ),
                  _filter(
                    'Aa',
                    l10n.editor_search_case,
                    _case,
                    (v) => _case = v,
                  ),
                  _filter(
                    'ab',
                    l10n.editor_search_word,
                    _word,
                    (v) => _word = v,
                  ),
                  TextButton(
                    onPressed: () => setState(() => _replace = !_replace),
                    child: Text(l10n.editor_search_replace),
                  ),
                ],
              ),
              if (_replace) ...[
                TextField(
                  controller: _replacement,
                  decoration: InputDecoration(
                    labelText: l10n.editor_search_replace,
                    helperText: _regex
                        ? l10n.editor_search_regex_group(r'${1}')
                        : null,
                  ),
                ),
                if (!_model.running && groups.isNotEmpty)
                  TextButton(
                    onPressed: canReplace
                        ? () => unawaited(_replaceMatches())
                        : null,
                    child: Text(
                      _model.complete
                          ? l10n.editor_search_replace_all
                          : l10n.editor_search_replace_shown,
                    ),
                  ),
              ],
              Row(
                spacing: KrillSpace.rowGap,
                children: [
                  Expanded(
                    child: TextField(
                      controller: _include,
                      onChanged: (_) => _update(),
                      decoration: InputDecoration(
                        labelText: l10n.editor_search_include,
                        isDense: true,
                      ),
                    ),
                  ),
                  Expanded(
                    child: TextField(
                      controller: _exclude,
                      onChanged: (_) => _update(),
                      decoration: InputDecoration(
                        labelText: l10n.editor_search_exclude,
                        isDense: true,
                      ),
                    ),
                  ),
                ],
              ),
              if (_model.running)
                Row(
                  children: [
                    Expanded(
                      child: Text(
                        l10n.editor_search_running(_model.count),
                        style: KrillType.uiMeta,
                      ),
                    ),
                    TextButton(
                      onPressed: _model.cancel,
                      child: Text(l10n.editor_search_stop),
                    ),
                  ],
                ),
              if (_model.truncated && !_model.incomplete)
                Text(l10n.editor_search_truncated, style: KrillType.uiMeta),
              if ((_model.truncated || _model.incomplete) && !_model.running)
                Text(
                  l10n.editor_search_partial_scope(_model.count, groups.length),
                  style: KrillType.uiMeta,
                ),
              if (error != null)
                Row(
                  spacing: KrillSpace.rowGap,
                  children: [
                    const Icon(
                      Icons.error_outline,
                      color: KrillColors.feedbackError,
                    ),
                    Expanded(child: Text(error)),
                  ],
                ),
              Expanded(
                child: ListView.builder(
                  itemCount: groups.length,
                  itemBuilder: (context, index) {
                    final entry = groups[index];
                    return ExpansionTile(
                      key: PageStorageKey(entry.key),
                      initiallyExpanded: index == 0,
                      expansionAnimationStyle: AnimationStyle.noAnimation,
                      title: Tooltip(
                        message: entry.key,
                        child: Text(
                          '${entry.key} · ${entry.value.length}',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      children: [
                        if (_replace)
                          TextButton(
                            onPressed: canReplace
                                ? () => unawaited(
                                    _replaceMatches(file: entry.key),
                                  )
                                : null,
                            child: Text(
                              _model.complete
                                  ? l10n.editor_search_replace_file
                                  : l10n.editor_search_replace_shown_file,
                            ),
                          ),
                        for (final hit in entry.value) _hit(hit),
                      ],
                    );
                  },
                ),
              ),
            ],
          ),
        );
      },
    );
  }

  Widget _filter(
    String value,
    String label,
    bool selected,
    ValueChanged<bool> change,
  ) => Tooltip(
    message: label,
    child: FilterChip(
      label: Text(value),
      selected: selected,
      onSelected: (selected) {
        setState(() => change(selected));
        _update();
      },
    ),
  );

  Widget _hit(SearchHit hit) {
    final excerpt = hit.preview;
    final column = hit.character;
    final start = column < 40
        ? column
        : column >= 80
        ? String.fromCharCodes(excerpt.runes.take(40)).length
        : null;
    final offset = start == null ? 0 : utf16Column(excerpt, start);
    final end = start == null
        ? 0
        : utf16Column(
            excerpt,
            start + hit.endCharacter - column,
          ).clamp(offset, excerpt.length);
    return InkWell(
      onTap: () => widget.onOpen(hit.path, Pos(hit.line, column)),
      child: Padding(
        padding: const EdgeInsets.symmetric(
          horizontal: KrillSpace.rowX,
          vertical: 4,
        ),
        child: Row(
          spacing: KrillSpace.rowGap,
          children: [
            Text('${hit.line + 1}', style: KrillType.uiMeta),
            Expanded(
              child: Text.rich(
                TextSpan(
                  children: [
                    TextSpan(text: excerpt.substring(0, offset)),
                    TextSpan(
                      text: excerpt.substring(offset, end),
                      style: const TextStyle(color: KrillColors.accentBase),
                    ),
                    TextSpan(text: excerpt.substring(end)),
                  ],
                ),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
              ),
            ),
          ],
        ),
      ),
    );
  }

  @override
  void dispose() {
    _cancellation?.cancel();
    _model.dispose();
    _query.dispose();
    _replacement.dispose();
    _include.dispose();
    _exclude.dispose();
    super.dispose();
  }
}
