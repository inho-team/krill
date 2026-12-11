import 'dart:async';
import 'dart:io';

import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../model/rpc_text.dart';
import '../theme/tokens.dart';
import 'branch_picker.dart';
import 'pr_sheet.dart';
import 'scm_controls.dart';
import 'scm_model.dart';

class ScmPanel extends StatefulWidget {
  const ScmPanel({
    super.key,
    required this.model,
    this.onOpenFile,
    this.onOpenLog,
    this.phone = false,
  });

  final ScmModel model;
  final ValueChanged<String>? onOpenFile;
  final VoidCallback? onOpenLog;
  final bool phone;

  @override
  State<ScmPanel> createState() => _ScmPanelState();
}

class _ScmPanelState extends State<ScmPanel> {
  final _message = TextEditingController();
  late StreamSubscription<ScmNotice> _notices;
  String? _submittedMessage;
  String? _branchToPush;
  bool _mutating = false;
  bool _linkFailed = false;

  ScmModel get _model => widget.model;
  double get _target =>
      widget.phone ? KrillSizes.touchMin : KrillSizes.pointerMin;
  ButtonStyle get _button => scmButtonStyle(widget.phone);

  @override
  void initState() {
    super.initState();
    _listen();
  }

  @override
  void didUpdateWidget(ScmPanel oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.model != _model) {
      unawaited(_notices.cancel());
      _message.clear();
      _submittedMessage = null;
      _branchToPush = null;
      _mutating = false;
      _linkFailed = false;
      _listen();
    }
  }

  void _listen() {
    _notices = _model.notices.listen((notice) {
      if (!mounted) return;
      setState(() {
        switch (notice) {
          case ScmCommitDone():
            if (_message.text == _submittedMessage) _message.clear();
            _submittedMessage = null;
          case ScmPushDone() || ScmPrCreated():
            _branchToPush = null;
          case ScmFailed(:final error):
            if (_model.runningJob == null) _submittedMessage = null;
            if (rpcCode(error) == 'branch_not_pushed') {
              _branchToPush = _model.status?['branch'] as String?;
            }
          default:
            break;
        }
      });
    });
  }

  @override
  void dispose() {
    unawaited(_notices.cancel());
    _message.dispose();
    super.dispose();
  }

  Future<void> _mutate(Future<void> Function() apply) async {
    if (_mutating) return;
    final model = _model;
    setState(() => _mutating = true);
    try {
      await apply();
    } finally {
      if (mounted && model == _model) setState(() => _mutating = false);
    }
  }

  Future<void> _push(AppLocalizations l10n) async {
    final model = _model;
    final branch = model.status?['branch'];
    if (widget.phone &&
        !await confirmScmAction(
          context,
          message: l10n.scm_confirm_push,
          action: l10n.scm_push,
        )) {
      return;
    }
    if (mounted &&
        model == _model &&
        branch == model.status?['branch'] &&
        _canPush(model.allowed)) {
      await model.push();
    }
  }

  bool get _needsPush =>
      _branchToPush != null && _branchToPush == _model.status?['branch'];

  bool _canPush(ScmActions allowed) =>
      !_mutating && (allowed.push || (_needsPush && allowed.checkout));

  Future<void> _sequence(String action, AppLocalizations l10n) async {
    final model = _model;
    final operation = model.status?['operation'];
    if (widget.phone &&
        action == 'abort' &&
        !await confirmScmAction(
          context,
          message: l10n.scm_confirm_abort,
          action: l10n.scm_abort,
        )) {
      return;
    }
    if (mounted &&
        model == _model &&
        operation == model.status?['operation'] &&
        model.allowed.sequence) {
      await _mutate(() => model.sequence(action));
    }
  }

  Future<void> _pick(
    JsonObject commit,
    bool revert,
    AppLocalizations l10n,
  ) async {
    final model = _model;
    final branch = model.status?['branch'];
    final target = branch as String? ?? l10n.scm_detached;
    final short = commit['short'] as String;
    if (!await confirmScmAction(
      context,
      message: revert
          ? l10n.scm_confirm_revert(short, target)
          : l10n.scm_confirm_pick(short, target),
      action: revert ? l10n.scm_revert : l10n.scm_cherry_pick,
    )) {
      return;
    }
    if (mounted &&
        model == _model &&
        branch == model.status?['branch'] &&
        model.allowed.pick) {
      await _mutate(
        () => model.pick([commit['hash'] as String], revert: revert),
      );
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: _model,
    builder: (context, _) {
      final l10n = AppLocalizations.of(context);
      final status = _model.status;
      if (status == null) {
        return Padding(
          padding: const EdgeInsets.all(KrillSpace.rowX),
          child: Text(l10n.d3_loading_changes, style: KrillType.uiMeta),
        );
      }
      return _content(status, l10n);
    },
  );

  Widget _content(JsonObject status, AppLocalizations l10n) {
    final allowed = _model.allowed;
    final entries = (status['entries'] as List).cast<JsonObject>();
    final conflicts = {...?(status['conflicts'] as List?)?.cast<String>()};
    final staged = <JsonObject>[];
    final changed = <JsonObject>[];
    for (final entry in entries) {
      if (conflicts.contains(entry['path'])) continue;
      if (_modified(entry['index'])) staged.add(entry);
      if (_modified(entry['worktree']) || entry['index'] == '?') {
        changed.add(entry);
      }
    }
    final ahead = status['ahead'] as int;
    final behind = status['behind'] as int;
    final pr = _model.pr;
    final canStage =
        !_mutating &&
        (allowed.checkout ||
            allowed.sequence ||
            status['operation'] == 'merge' ||
            status['operation'] == 'rebase');
    return ListView(
      padding: const EdgeInsets.all(KrillSpace.rowX),
      children: [
        Wrap(
          crossAxisAlignment: WrapCrossAlignment.center,
          alignment: WrapAlignment.spaceBetween,
          spacing: KrillSpace.rowGap,
          children: [
            Text(
              '${status['branch'] ?? l10n.scm_detached}  ↑$ahead ↓$behind',
              style: KrillType.uiMeta,
            ),
            TextButton(
              style: _button,
              onPressed: !_mutating && allowed.checkout
                  ? () => showBranchPicker(context, _model, phone: widget.phone)
                  : null,
              child: Text(l10n.scm_branch),
            ),
          ],
        ),
        if (status['operation'] case final String operation)
          _operation(operation, conflicts.length, allowed, l10n),
        if (staged.isNotEmpty)
          ..._group(l10n.scm_staged, staged, true, canStage, l10n),
        if (changed.isNotEmpty)
          ..._group(l10n.scm_changes, changed, false, canStage, l10n),
        if (conflicts.isNotEmpty) ...[
          const Divider(),
          Text(
            '${l10n.scm_conflicts} (${conflicts.length})',
            style: KrillType.uiLabel,
          ),
          for (final file in conflicts)
            _fileRow(
              file,
              marker: const Icon(
                Icons.warning_amber,
                size: KrillSizes.icon,
                color: KrillColors.feedbackWarning,
              ),
              checked: false,
              canStage: canStage,
              l10n: l10n,
            ),
        ],
        if (entries.isEmpty && conflicts.isEmpty)
          Text(l10n.d3_empty_changes, style: KrillType.uiMeta),
        if (status['truncated'] == true)
          Text(l10n.d3_list_truncated, style: KrillType.uiMeta),
        const SizedBox(height: KrillSpace.paneGap),
        TextField(
          controller: _message,
          minLines: 2,
          maxLines: 5,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(labelText: l10n.scm_commit_message),
        ),
        const SizedBox(height: KrillSpace.paneGap),
        Wrap(
          spacing: KrillSpace.rowGap,
          runSpacing: KrillSpace.rowGap,
          children: [
            FilledButton(
              style: _button,
              onPressed:
                  !_mutating &&
                      allowed.commit &&
                      _message.text.trim().isNotEmpty
                  ? () {
                      _submittedMessage = _message.text;
                      unawaited(_model.commit(_message.text.trim()));
                    }
                  : null,
              child: Text(
                _submittedMessage != null &&
                        !allowed.checkout &&
                        status['operation'] == null
                    ? l10n.scm_committing
                    : l10n.scm_commit,
              ),
            ),
            if (!_needsPush)
              OutlinedButton(
                style: _button,
                onPressed: _canPush(allowed) ? () => _push(l10n) : null,
                child: Text(
                  ahead > 0
                      ? '${l10n.scm_push} ↑$ahead'
                      : allowed.push
                      ? l10n.scm_push_origin
                      : l10n.scm_push,
                ),
              ),
            if (pr != null)
              TextButton.icon(
                style: _button,
                onPressed: _onDesktop ? () => _openPr(pr['url']) : null,
                icon: const Icon(Icons.open_in_new, size: KrillSizes.icon),
                label: Text('PR #${pr['number']} · ${_prState(pr, l10n)}'),
              )
            else
              OutlinedButton(
                style: _button,
                onPressed: !_mutating && allowed.prCreate
                    ? () => showPrSheet(context, _model)
                    : null,
                child: Text(l10n.scm_create_pr),
              ),
          ],
        ),
        if (_needsPush)
          _warning(l10n.scm_branch_not_pushed, [
            TextButton(
              style: _button,
              onPressed: _canPush(allowed) ? () => _push(l10n) : null,
              child: Text(ahead == 0 ? l10n.scm_push_origin : l10n.scm_push),
            ),
          ]),
        if (_linkFailed) _warning(l10n.scm_external_link_error, const []),
        const Divider(),
        Text(l10n.scm_recent_commits, style: KrillType.uiLabel),
        for (final commit in _model.recent.take(10))
          _recentCommit(commit, allowed, l10n),
        if (widget.onOpenLog case final open?)
          Align(
            alignment: AlignmentDirectional.centerEnd,
            child: TextButton(
              style: _button,
              onPressed: open,
              child: Text(l10n.scm_open_log),
            ),
          ),
      ],
    );
  }

  Widget _operation(
    String operation,
    int count,
    ScmActions allowed,
    AppLocalizations l10n,
  ) {
    final name = switch (operation) {
      'cherry_pick' => 'cherry-pick',
      _ => operation,
    };
    return _warning(
      [
        l10n.scm_operation(name),
        if (count > 0) l10n.scm_conflict_count(count),
        if (!allowed.sequence) l10n.scm_finish_terminal,
      ].join(' · '),
      [
        if (allowed.sequence)
          for (final (action, label) in [
            ('continue', l10n.scm_continue),
            ('skip', l10n.scm_skip),
            ('abort', l10n.scm_abort),
          ])
            TextButton(
              style: _button,
              onPressed: _mutating ? null : () => _sequence(action, l10n),
              child: Text(label),
            ),
      ],
    );
  }

  Widget _warning(String text, List<Widget> actions) => Semantics(
    liveRegion: true,
    child: Container(
      padding: const EdgeInsets.all(KrillSpace.rowX),
      decoration: BoxDecoration(
        border: Border.all(color: KrillColors.feedbackWarning),
        borderRadius: BorderRadius.circular(KrillRadius.row),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            spacing: KrillSpace.rowGap,
            children: [
              const Icon(
                Icons.warning_amber,
                size: KrillSizes.icon,
                color: KrillColors.feedbackWarning,
              ),
              Expanded(child: Text(text, style: KrillType.uiLabel)),
            ],
          ),
          if (actions.isNotEmpty) Wrap(children: actions),
        ],
      ),
    ),
  );

  static bool _modified(Object? mark) => switch (mark) {
    '.' || ' ' || '?' || '!' || null => false,
    _ => true,
  };

  Future<void> _stage(List<String> files, bool staged) =>
      _mutate(() => staged ? _model.unstage(files) : _model.stage(files));

  List<Widget> _group(
    String label,
    List<JsonObject> entries,
    bool staged,
    bool canStage,
    AppLocalizations l10n,
  ) => [
    const Divider(),
    Wrap(
      alignment: WrapAlignment.spaceBetween,
      crossAxisAlignment: WrapCrossAlignment.center,
      spacing: KrillSpace.rowGap,
      children: [
        Text('$label (${entries.length})', style: KrillType.uiLabel),
        TextButton(
          style: _button,
          onPressed: canStage
              ? () => _stage(
                  entries.map((e) => e['path'] as String).toList(),
                  staged,
                )
              : null,
          child: Text(staged ? l10n.scm_unstage_all : l10n.scm_stage_all),
        ),
      ],
    ),
    for (final entry in entries)
      _fileRow(
        entry['path'] as String,
        marker: Text(
          '${staged ? entry['index'] : (entry['index'] == '?' ? '?' : entry['worktree'])}',
          style: KrillType.uiMeta,
        ),
        checked: staged,
        canStage: canStage,
        l10n: l10n,
      ),
  ];

  Widget _fileRow(
    String file, {
    required Widget marker,
    required bool checked,
    required bool canStage,
    required AppLocalizations l10n,
  }) => Row(
    children: [
      SizedBox.square(
        dimension: _target,
        child: Tooltip(
          message: checked
              ? l10n.scm_unstage_file(file)
              : l10n.scm_stage_file(file),
          child: Checkbox(
            value: checked,
            visualDensity: VisualDensity.standard,
            onChanged: canStage ? (_) => _stage([file], checked) : null,
          ),
        ),
      ),
      Expanded(
        child: InkWell(
          onTap: widget.onOpenFile == null
              ? null
              : () => widget.onOpenFile!(file),
          child: ConstrainedBox(
            constraints: BoxConstraints(minHeight: _target),
            child: Row(
              spacing: KrillSpace.rowGap,
              children: [
                SizedBox(
                  width: KrillSizes.icon,
                  child: Center(child: marker),
                ),
                Expanded(child: Text(file, style: KrillType.uiBody)),
              ],
            ),
          ),
        ),
      ),
    ],
  );

  Widget _recentCommit(
    JsonObject commit,
    ScmActions allowed,
    AppLocalizations l10n,
  ) {
    final date = DateTime.fromMillisecondsSinceEpoch(
      (commit['time'] as int) * 1000,
    );
    final dateLabel = MaterialLocalizations.of(context).formatShortDate(date);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: KrillSpace.rowX),
      child: Row(
        spacing: KrillSpace.rowGap,
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '${commit['short']}  ${commit['subject']}',
                  style: KrillType.uiBody,
                ),
                Text(
                  '${commit['author']} · $dateLabel',
                  style: KrillType.uiMeta,
                ),
              ],
            ),
          ),
          if (widget.phone)
            PopupMenuButton<bool>(
              style: IconButton.styleFrom(
                minimumSize: const Size.square(KrillSizes.touchMin),
              ),
              enabled: allowed.pick && !_mutating,
              onSelected: (revert) => _pick(commit, revert, l10n),
              itemBuilder: (_) => [
                PopupMenuItem(value: false, child: Text(l10n.scm_cherry_pick)),
                PopupMenuItem(value: true, child: Text(l10n.scm_revert)),
              ],
            ),
        ],
      ),
    );
  }

  String _prState(JsonObject pr, AppLocalizations l10n) =>
      switch (pr['state']) {
        'OPEN' when pr['draft'] == true => l10n.scm_pr_draft,
        'OPEN' => l10n.scm_pr_open,
        'CLOSED' => l10n.scm_pr_closed,
        'MERGED' => l10n.scm_pr_merged,
        final state => state.toString(),
      };

  static bool get _onDesktop =>
      Platform.isMacOS || Platform.isWindows || Platform.isLinux;

  Future<void> _openPr(Object? url) async {
    final uri = url is String ? Uri.tryParse(url) : null;
    var opened = false;
    if (uri != null &&
        uri.host.isNotEmpty &&
        (uri.scheme == 'https' || uri.scheme == 'http')) {
      final (command, args) = Platform.isMacOS
          ? ('open', [uri.toString()])
          : Platform.isWindows
          ? ('rundll32.exe', ['url.dll,FileProtocolHandler', uri.toString()])
          : ('xdg-open', [uri.toString()]);
      try {
        opened = (await Process.run(command, args)).exitCode == 0;
      } on ProcessException {
        opened = false;
      }
    }
    if (mounted) setState(() => _linkFailed = !opened);
  }
}
