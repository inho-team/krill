import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/event_filter.dart';
import '../model/protocol.dart';
import '../model/rpc_text.dart';
import '../theme/tokens.dart';
import '../widgets/patch_view.dart';
import 'scm_controls.dart';
import 'scm_model.dart';

class GitLogView extends StatefulWidget {
  const GitLogView({
    super.key,
    required this.call,
    required this.raw,
    required this.path,
    this.model,
    this.phone = false,
    this.onConflict,
  });

  final JsonRpc call;
  final Stream<JsonObject> raw;
  final String path;
  final ScmModel? model;
  final bool phone;
  final VoidCallback? onConflict;

  @override
  State<GitLogView> createState() => _GitLogViewState();
}

class _GitLogViewState extends State<GitLogView> {
  static const _pageSize = 50;
  final _scroll = ScrollController();
  final _commits = <JsonObject>[];
  final _selection = <String>{};
  late StreamSubscription<JsonObject> _events;
  StreamSubscription<ScmNotice>? _notices;
  int _generation = 0;
  int? _anchor;
  bool _loading = false;
  bool _hasMore = true;
  bool _phoneSelecting = false;
  bool _applying = false;
  Object? _listError;
  Object? _actionError;
  String? _rev;
  Future<JsonObject>? _detail;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_loadAtEnd);
    _listen();
    _listenToModel();
    unawaited(_loadPage());
  }

  @override
  void didUpdateWidget(covariant GitLogView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.model != oldWidget.model) {
      unawaited(_notices?.cancel());
      _listenToModel();
    }
    if (widget.raw != oldWidget.raw || widget.path != oldWidget.path) {
      unawaited(_events.cancel());
      _listen();
      _rev = null;
      _refresh();
    }
  }

  void _listen() {
    _events = eventsOf(widget.raw, const {'git_changed'}).listen((event) {
      if (event['root'] == (widget.model?.status?['root'] ?? widget.path)) {
        _refresh();
      }
    });
  }

  void _listenToModel() {
    _notices = widget.model?.notices.listen((notice) {
      if (!mounted) return;
      switch (notice) {
        case ScmPickConflict():
          widget.onConflict?.call();
        case ScmFailed(:final error):
          setState(() => _actionError = error);
        default:
          break;
      }
    });
  }

  @override
  void dispose() {
    unawaited(_notices?.cancel());
    unawaited(_events.cancel());
    _scroll.dispose();
    super.dispose();
  }

  void _refresh() {
    _generation++;
    _loading = false;
    _hasMore = true;
    _commits.clear();
    _selection.clear();
    _anchor = null;
    _phoneSelecting = false;
    unawaited(_loadPage());
    if (_scroll.hasClients) _scroll.jumpTo(0);
  }

  void _loadAtEnd() {
    if (_scroll.position.extentAfter == 0 && _listError == null) {
      unawaited(_loadPage());
    }
  }

  Future<void> _loadPage() async {
    if (_loading || !_hasMore) return;
    final generation = _generation;
    setState(() {
      _loading = true;
      _listError = null;
    });
    try {
      final result = await widget.call('git.log', {
        'path': widget.path,
        'rev': ?_rev,
        'limit': _pageSize,
        'skip': _commits.length,
      });
      if (!mounted || generation != _generation) return;
      final page = (result['commits'] as List).cast<JsonObject>();
      setState(() {
        _commits.addAll(page);
        _hasMore = page.length == _pageSize;
      });
      if (_hasMore) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (mounted && _scroll.hasClients) _loadAtEnd();
        });
      }
    } catch (error) {
      if (mounted && generation == _generation) {
        setState(() => _listError = error);
      }
    } finally {
      if (mounted && generation == _generation) {
        setState(() => _loading = false);
      }
    }
  }

  Future<void> _chooseRef() async {
    final path = widget.path;
    final branches = widget.call('git.branches', {'path': path})..ignore();
    final l10n = AppLocalizations.of(context);
    final choice = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(l10n.scm_branch),
        content: SizedBox(
          width: KrillSizes.panelMin,
          child: FutureBuilder<JsonObject>(
            future: branches,
            builder: (context, snapshot) {
              if (snapshot.hasError) {
                return Text(rpcText(l10n, snapshot.error!));
              }
              final result = snapshot.data;
              if (result == null) {
                return const Center(child: CircularProgressIndicator());
              }
              return ListView(
                shrinkWrap: true,
                children: [
                  _refOption(context, 'HEAD', 'HEAD', _rev ?? 'HEAD'),
                  for (final branch
                      in (result['local'] as List).cast<JsonObject>())
                    _refOption(
                      context,
                      branch['name'] as String,
                      'refs/heads/${branch['name']}',
                      _rev,
                    ),
                  for (final name in (result['remote'] as List).cast<String>())
                    _refOption(context, name, 'refs/remotes/$name', _rev),
                ],
              );
            },
          ),
        ),
      ),
    );
    if (!mounted || widget.path != path || choice == null) return;
    final next = choice == 'HEAD' ? null : choice;
    if (next == _rev) return;
    setState(() {
      _rev = next;
      _detail = null;
      _actionError = null;
    });
    _refresh();
  }

  Widget _refOption(
    BuildContext context,
    String label,
    String value,
    String? current,
  ) => ListTile(
    title: Text(label),
    selected: value == current,
    minTileHeight: widget.phone ? KrillSizes.touchMin : KrillSizes.pointerMin,
    onTap: () => Navigator.pop(context, value),
  );

  void _select(int index, {bool longPress = false}) {
    if (_applying) return;
    final hash = _commits[index]['hash'] as String;
    final keys = HardwareKeyboard.instance;
    if (widget.phone) {
      if (longPress || _phoneSelecting) {
        setState(() {
          _phoneSelecting = true;
          _toggle(hash);
        });
      } else {
        final detail = _readDetail(hash);
        unawaited(
          Navigator.of(context).push(
            MaterialPageRoute<void>(
              builder: (context) => Scaffold(
                appBar: AppBar(
                  title: Text(AppLocalizations.of(context).scm_commit),
                ),
                body: SafeArea(
                  top: false,
                  child: _commitDetail(detail, wrap: true),
                ),
              ),
            ),
          ),
        );
      }
      return;
    }

    setState(() {
      final anchor = _anchor;
      if (keys.isShiftPressed && anchor != null) {
        final start = index < anchor ? index : anchor;
        final end = index > anchor ? index : anchor;
        _selection
          ..clear()
          ..addAll(
            _commits.getRange(start, end + 1).map((c) => c['hash'] as String),
          );
        return;
      }
      _anchor = index;
      if (keys.isMetaPressed || keys.isControlPressed) {
        _toggle(hash);
      } else {
        _selection
          ..clear()
          ..add(hash);
      }
      _detail = _readDetail(hash);
    });
  }

  void _toggle(String hash) {
    if (!_selection.remove(hash)) _selection.add(hash);
  }

  Future<JsonObject> _readDetail(String hash) =>
      widget.call('git.show_commit', {'path': widget.path, 'commit': hash})
        ..ignore();

  Future<void> _pick({required bool revert}) async {
    final model = widget.model;
    if (_applying ||
        model == null ||
        !model.allowed.pick ||
        _selection.isEmpty) {
      return;
    }
    final commits = [
      for (final commit in revert ? _commits : _commits.reversed)
        if (_selection.contains(commit['hash'])) commit['hash'] as String,
    ];
    final generation = _generation;
    final branch = model.status?['branch'] as String?;
    final l10n = AppLocalizations.of(context);
    final target = branch ?? l10n.scm_detached;
    setState(() {
      _applying = true;
      _actionError = null;
    });
    try {
      final confirmed = await confirmScmAction(
        context,
        message: revert
            ? l10n.scm_log_confirm_revert(commits.length, target)
            : l10n.scm_log_confirm_pick(commits.length, target),
        action: revert ? l10n.scm_revert : l10n.scm_cherry_pick,
      );
      if (!confirmed ||
          !mounted ||
          widget.model != model ||
          generation != _generation ||
          model.status?['branch'] != branch ||
          !model.allowed.pick) {
        return;
      }
      await model.pick(commits, revert: revert);
    } finally {
      if (mounted) setState(() => _applying = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final list = ListenableBuilder(
      listenable: widget.model ?? const AlwaysStoppedAnimation(0),
      builder: (context, _) {
        final canPick =
            !_applying &&
            _selection.isNotEmpty &&
            widget.model?.allowed.pick == true;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Wrap(
              children: [
                TextButton(
                  style: scmButtonStyle(widget.phone),
                  onPressed: _applying ? null : _chooseRef,
                  child: Text(
                    _rev?.replaceFirst(RegExp(r'^refs/(heads|remotes)/'), '') ??
                        'HEAD',
                  ),
                ),
                TextButton(
                  style: scmButtonStyle(widget.phone),
                  onPressed: canPick ? () => _pick(revert: false) : null,
                  child: Text(l10n.scm_cherry_pick),
                ),
                TextButton(
                  style: scmButtonStyle(widget.phone),
                  onPressed: canPick ? () => _pick(revert: true) : null,
                  child: Text(l10n.scm_revert),
                ),
                if (_phoneSelecting)
                  TextButton(
                    style: scmButtonStyle(true),
                    onPressed: _applying
                        ? null
                        : () => setState(() {
                            _phoneSelecting = false;
                            _selection.clear();
                          }),
                    child: Text(l10n.d1_cancel),
                  ),
              ],
            ),
            if (_actionError case final error?)
              Padding(
                padding: const EdgeInsets.all(KrillSpace.rowX),
                child: Text(rpcText(l10n, error)),
              ),
            const Divider(height: KrillSizes.border),
            Expanded(child: _commitList(l10n)),
          ],
        );
      },
    );
    if (widget.phone) return list;
    return Row(
      children: [
        Expanded(child: list),
        const VerticalDivider(width: KrillSizes.border),
        Expanded(
          flex: 2,
          child: _detail == null
              ? Center(child: Text(l10n.scm_log_select_commit))
              : _commitDetail(_detail!, wrap: false),
        ),
      ],
    );
  }

  Widget _commitList(AppLocalizations l10n) {
    if (_commits.isEmpty && !_loading && _listError == null) {
      return Center(child: Text(l10n.scm_log_empty));
    }
    return ListView.builder(
      controller: _scroll,
      itemCount: _commits.length + ((_loading || _listError != null) ? 1 : 0),
      itemBuilder: (context, index) {
        if (index == _commits.length) {
          final error = _listError;
          return error == null
              ? const Center(child: CircularProgressIndicator())
              : Column(
                  children: [
                    Text(rpcText(l10n, error)),
                    TextButton(
                      style: scmButtonStyle(widget.phone),
                      onPressed: _loadPage,
                      child: Text(l10n.common_retry),
                    ),
                  ],
                );
        }
        final commit = _commits[index];
        final selected = _selection.contains(commit['hash']);
        return ListTile(
          contentPadding: const EdgeInsets.symmetric(
            horizontal: KrillSpace.rowX,
          ),
          minTileHeight: widget.phone
              ? KrillSizes.touchMin
              : KrillSizes.pointerMin,
          title: Text(commit['subject'] as String, style: KrillType.uiBody),
          subtitle: Text(
            "${commit['short']} · ${commit['author']} · ${_date(context, commit)}",
            style: KrillType.uiMeta,
          ),
          selected: selected,
          selectedTileColor: KrillColors.overlaySelected,
          trailing: selected
              ? const Icon(Icons.check, size: KrillSizes.icon)
              : null,
          onTap: _applying ? null : () => _select(index),
          onLongPress: widget.phone && !_applying
              ? () => _select(index, longPress: true)
              : null,
        );
      },
    );
  }

  String _date(
    BuildContext context,
    JsonObject commit, {
    bool withTime = false,
  }) {
    final date = DateTime.fromMillisecondsSinceEpoch(
      (commit['time'] as int) * 1000,
    );
    final locale = MaterialLocalizations.of(context);
    final day = locale.formatShortDate(date);
    if (!withTime) return day;
    return '$day ${locale.formatTimeOfDay(TimeOfDay.fromDateTime(date), alwaysUse24HourFormat: MediaQuery.alwaysUse24HourFormatOf(context))}';
  }

  Widget _commitDetail(
    Future<JsonObject> detail, {
    required bool wrap,
  }) => FutureBuilder<JsonObject>(
    future: detail,
    builder: (context, snapshot) {
      if (snapshot.connectionState != ConnectionState.done) {
        return const Center(child: CircularProgressIndicator());
      }
      if (snapshot.hasError) {
        return Center(
          child: Text(rpcText(AppLocalizations.of(context), snapshot.error!)),
        );
      }
      final result = snapshot.data!;
      final commit = result['commit'] as JsonObject;
      final body = (result['body'] as String).trimRight();
      return LayoutBuilder(
        builder: (context, constraints) {
          return Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              ConstrainedBox(
                constraints: BoxConstraints(
                  maxHeight: constraints.maxHeight / 2,
                ),
                child: SingleChildScrollView(
                  padding: const EdgeInsets.all(KrillSpace.rowX),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    spacing: KrillSpace.rowGap,
                    children: [
                      Text(
                        commit['subject'] as String,
                        style: KrillType.uiLabel,
                      ),
                      Text(
                        "${commit['author']} · ${_date(context, commit, withTime: true)} · ${commit['short']}",
                        style: KrillType.uiMeta,
                      ),
                      if (body.isNotEmpty) SelectableText(body),
                    ],
                  ),
                ),
              ),
              const Divider(height: KrillSizes.border),
              Expanded(
                child: PatchView(
                  patch: result['patch'] as String,
                  truncated: result['truncated'] == true,
                  wrap: wrap,
                ),
              ),
            ],
          );
        },
      );
    },
  );
}
