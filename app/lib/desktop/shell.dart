import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../editor/desktop/comment_composer.dart';
import '../editor/desktop/conflict_view.dart';
import '../editor/desktop/editor_tab_view.dart';
import '../editor/desktop/editor_tabs.dart';
import '../editor/desktop/intel/desktop_intel_session.dart';
import '../editor/desktop/intel/edit_preview.dart';
import '../editor/desktop/intel/hierarchy_view.dart';
import '../editor/desktop/intel/locations_view.dart';
import '../editor/desktop/intel/problems_view.dart';
import '../editor/desktop/open_editor.dart';
import '../editor/desktop/path_links.dart';
import '../editor/desktop/recovery_dialog.dart';
import '../editor/desktop/search_view.dart';
import '../editor/document.dart';
import '../editor/editor_measurement.dart';
import '../editor/intel/intel_bridge.dart' show RunTarget, RustIntelBridge;
import '../editor/intel/edit_applier.dart';
import '../editor/intel/intel_document.dart';
import '../editor/protocol.dart' show EditorErrors;
import '../editor/registry.dart';
import '../editor/rpc.dart';
import '../editor/run/run_launcher.dart';
import '../editor/syntax.dart';
import '../inbox/inbox_view.dart';
import '../l10n/app_localizations.dart';
import '../model/agents.dart';
import '../model/action_key.dart';
import '../model/layout_editor.dart';
import '../model/machine_state.dart';
import '../model/protocol.dart';
import '../platform/window_chrome.dart';
import '../scm/scm_model.dart';
import '../theme/tokens.dart';
import 'goto_picker.dart';
import 'palette.dart';
import 'pane_frame.dart';
import 'rail.dart';
import 'sheet.dart';
import 'sidebar.dart';
import 'side_panel.dart';
import 'tab_row.dart';
import 'toasts.dart';

class DesktopShell extends StatefulWidget {
  const DesktopShell({
    super.key,
    required this.machine,
    this.local = true,
    this.editorSession,
    this.footer,
    this.appDir,
    this.wikiMachineId,
    this.openWikiBatch,
    this.onReviewOnMachine,
    this.onPairCurator,
  });

  final MachineState machine;
  final bool local;
  final DesktopEditorSession? editorSession;
  final Widget Function(bool compact)? footer;
  final String? appDir;
  final String? wikiMachineId;
  final int? openWikiBatch;
  final void Function(String, int)? onReviewOnMachine;
  final VoidCallback? onPairCurator;

  @override
  State<DesktopShell> createState() => _DesktopShellState();
}

class DesktopEditorSession {
  DesktopEditorSession(this.machine);

  final MachineState machine;
  EditorTabs? _tabs;
  EditorTabs? get tabs => _tabs;

  EditorTabs openTabs() => _tabs ??= EditorTabs(
    registry: DocRegistry(
      rpc: MachineEditorRpc(machine),
      syntax: rustSyntaxHighlighter,
      readConfig: (path) async {
        try {
          return (await machine.call('fs.read', {'path': path}))['text']
              as String?;
        } on RpcFailure {
          return null;
        }
      },
    ),
  );

  void dispose() => _tabs?.dispose();
}

class _DesktopShellState extends State<DesktopShell> {
  late DesktopEditorSession _editorSession;
  EditorTabs? get _editorTabs => _editorSession.tabs;
  DesktopIntelSession? _intel;

  void _attachEditors() {
    _editorSession = widget.editorSession ?? DesktopEditorSession(_machine);
    if (_editorTabs case final tabs?) _listenToEditors(tabs);
  }

  EditorTabs _openEditorTabs() {
    if (_editorTabs case final tabs?) return tabs;
    final tabs = _editorSession.openTabs();
    _listenToEditors(tabs);
    return tabs;
  }

  void _listenToEditors(EditorTabs tabs) {
    tabs.registry.onClose = (path) => _intel?.diagnostics.remove(path);
    tabs
      ..confirmClose = _confirmEditorClose
      ..save = _saveEditor
      ..onNotice = (notice) {
        if (!mounted) return;
        _toast(switch (notice) {
          EditorNotice.reloadedRemote => _l10n.editor_reloaded_remote,
          EditorNotice.leaseLost => _l10n.editor_lease_lost,
          EditorNotice.editRejected => _l10n.editor_edit_rejected,
        }, kind: ToastKind.warning);
      }
      ..onError = (_) {
        if (mounted) _toast(_l10n.d1_operation_failed, kind: ToastKind.error);
      }
      ..addListener(_editorTabsChanged);
  }

  void _editorTabsChanged() {
    if (mounted) {
      _updateIntelligence();
      setState(() {});
    }
  }

  void _updateIntelligence() {
    final space = _space;
    final tab = space == null ? null : _editorTabs?.activeTab(space.id);
    final visible =
        _machine.phase == ConnectionPhase.live &&
        tab != null &&
        tab.doc?.isAttached == true &&
        tab.kind is! HistoryTab;
    if (visible && RustIntelBridge.available) {
      _intel ??= DesktopIntelSession(
        machine: _machine,
        onLocations: () => _showEditorPanel(DesktopPanelKind.references),
        onHierarchy: () => _showEditorPanel(DesktopPanelKind.hierarchy),
        onProblems: () => _showEditorPanel(DesktopPanelKind.problems),
        onSearch: _showSearch,
        onRun: _runEditorTarget,
        onServerEditExpired: () {
          if (mounted) {
            _toast(_l10n.editor_edit_request_expired, kind: ToastKind.warning);
          }
        },
        workspaceRoot: () => _space?.path,
        onMessage: (message, type) {
          if (!mounted) return;
          _toast(
            message,
            kind: switch (type) {
              1 => ToastKind.error,
              2 => ToastKind.warning,
              _ => ToastKind.info,
            },
          );
        },
      );
    }
    _intel?.setVisible(visible);
  }

  void _detachEditors({required bool owned}) {
    _editorTabs?.registry.onClose = null;
    _editorTabs
      ?..removeListener(_editorTabsChanged)
      ..confirmClose = null
      ..save = null
      ..onNotice = null
      ..onError = null;
    if (owned) _editorSession.dispose();
  }

  Future<bool> _saveEditor(EditorTab tab) async {
    final doc = tab.doc;
    if (doc == null || doc.readOnly) return false;
    return _showSaveResult(doc, await doc.save());
  }

  Future<void> _compareEditor(EditorTab tab) async {
    final doc = tab.doc;
    if (doc == null) return;
    if (doc.recoveryRemoteText case final remote?) {
      await showDialog<bool>(
        context: context,
        builder: (context) =>
            ConflictView.recovery(doc: doc, remoteText: remote),
      );
    } else {
      await _showSaveResult(doc, await doc.readConflict());
    }
  }

  Future<bool> _showSaveResult(EditorDocument doc, SaveResult result) async {
    if (!mounted) return false;
    switch (result) {
      case Saved():
        setState(() => _panelRefresh++);
        return true;
      case SaveConflict():
        return await showDialog<bool>(
              context: context,
              builder: (context) => ConflictView(doc: doc, conflict: result),
            ) ==
            true;
      case SaveFailed(:final code):
        _toast(
          code == EditorErrors.composing
              ? _l10n.editor_finish_composing
              : _l10n.d1_operation_failed,
          kind: ToastKind.error,
        );
        return false;
    }
  }

  Future<EditorCloseChoice> _confirmEditorClose(EditorTab tab) async =>
      await showDialog<EditorCloseChoice>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(_l10n.editor_unsaved_close),
          content: Text(editorBasename(tab.kind.path)),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, EditorCloseChoice.cancel),
              child: Text(_l10n.editor_cancel),
            ),
            TextButton(
              onPressed: () =>
                  Navigator.pop(context, EditorCloseChoice.discard),
              child: Text(_l10n.editor_discard),
            ),
            TextButton(
              onPressed: () => Navigator.pop(context, EditorCloseChoice.save),
              child: Text(_l10n.editor_save),
            ),
          ],
        ),
      ) ??
      EditorCloseChoice.cancel;
  final _tabBySpace = <String, String>{};
  final _focusNodes = <int, FocusNode>{};
  final _paneKeys = <int, GlobalKey>{};
  final _pinned = <int>{};
  final _notices = <ToastNotice>[];
  final _noticeTimers = <int, Timer>{};
  final _searchFocus = FocusNode(debugLabel: 'Sidebar search');
  final _tabFocus = FocusNode(debugLabel: 'Active tab');
  final _recentCommands = <String>[];
  final _openPanels = <String, DesktopPanelKind>{};
  String _searchSeed = '';
  int _searchReveal = 0;
  final _lastPanels = <String, DesktopPanelKind>{};
  final _panelFocus = FocusNode(debugLabel: 'First panel row');
  double _panelWidth = KrillSizes.panelSide;
  int _panelRefresh = 0;
  bool _startedEditorMeasurement = false;

  void _measureEditorIfReady() {
    if (!EditorMeasurement.enabled ||
        _startedEditorMeasurement ||
        _machine.phase != ConnectionPhase.live) {
      return;
    }
    final space = _space;
    if (space == null) return;
    _startedEditorMeasurement = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      unawaited(
        EditorMeasurement(_openEditorTabs(), space.id).run().catchError((
          Object error,
        ) {
          debugPrint('Editor measurement failed: $error');
        }),
      );
    });
  }

  final _changeRoots = <String, String>{};
  ConnectionPhase? _previousPhase;
  bool _popupOpen = false;
  InboxView? _inbox;
  late int? _pendingWikiBatch = widget.openWikiBatch;
  Map<int, AgentStatus?> _previousStatuses = {};
  bool _hasSnapshot = false;
  String? _spaceId;
  int? _focused;
  int? _zoomed;
  int _nextToast = 0;
  double _sidebarWidth = KrillSizes.sidebar;
  bool _collapsed = false;
  bool _expandNarrow = false;
  String? _loadedBranchSpace;
  String? _branch;

  MachineState get _machine => widget.machine;
  AppLocalizations get _l10n => AppLocalizations.of(context);
  LayoutEditor get _editor => LayoutEditor(
    current: () => _machine.layout,
    call: _machine.call,
    onSaved: _machine.acceptLayout,
  );

  Space? get _space {
    final spaces = _machine.layout.spaces;
    return spaces.where((space) => space.id == _spaceId).firstOrNull ??
        spaces.firstOrNull;
  }

  LayoutTab? get _tab {
    final space = _space;
    if (space == null) return null;
    return space.tabs
            .where((tab) => tab.id == _tabBySpace[space.id])
            .firstOrNull ??
        space.tabs.firstOrNull;
  }

  @override
  void initState() {
    super.initState();
    _attachEditors();
    _hasSnapshot = _machine.phase == ConnectionPhase.live;
    _previousStatuses = _machine.terms.map(
      (id, term) => MapEntry(id, term.status),
    );
    _machine.addListener(_changed);
    _updateIntelligence();
    _measureEditorIfReady();
    FocusManager.instance.addEarlyKeyEventHandler(_onShortcut);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted) {
        unawaited(_loadBranch());
        _openPendingWikiBatch();
      }
    });
  }

  @override
  void didUpdateWidget(DesktopShell oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.editorSession != widget.editorSession ||
        (oldWidget.machine != _machine && widget.editorSession == null)) {
      _detachEditors(owned: oldWidget.editorSession == null);
      _attachEditors();
    }
    if (oldWidget.machine != _machine) {
      _inbox = null;
      _retryTerminalAction = null;
      _intel?.dispose();
      _intel = null;
      oldWidget.machine.removeListener(_changed);
      _machine.addListener(_changed);
      _loadedBranchSpace = null;
      _hasSnapshot = _machine.phase == ConnectionPhase.live;
      _previousStatuses = _machine.terms.map(
        (id, term) => MapEntry(id, term.status),
      );
    }
    _updateIntelligence();
  }

  void _changed() {
    _openPendingWikiBatch();
    final terms = _machine.terms;
    final phase = _machine.phase;
    if (_previousPhase == ConnectionPhase.reconnecting &&
        phase == ConnectionPhase.live) {
      _panelRefresh++;
      _loadedBranchSpace = null;
      final retry = _retryTerminalAction;
      _retryTerminalAction = null;
      if (retry != null) unawaited(_runTerminalAction(retry));
    }
    _previousPhase = phase;
    final alerts = <TermInfo>[];
    for (final term in terms.values) {
      if (_hasSnapshot &&
          term.agent != null &&
          term.status == AgentStatus.blocked &&
          _previousStatuses[term.id] != AgentStatus.blocked) {
        alerts.add(term);
      }
    }
    _previousStatuses = terms.map((id, term) => MapEntry(id, term.status));
    _hasSnapshot |= _machine.phase == ConnectionPhase.live;
    _refreshSelection();
    _updateIntelligence();
    _measureEditorIfReady();
    setState(() {});
    for (final term in alerts) {
      _toast(
        _l10n.d1_toast_blocked_title(terminalTitle(_l10n, term)),
        body: _l10n.d1_toast_blocked_hint,
        kind: ToastKind.blocked,
        term: term.id,
      );
    }
    unawaited(_loadBranch());
  }

  void _refreshSelection() {
    final panes = _tab?.root.panes;
    if (panes?.any((pane) => pane.term == _focused) != true) {
      _focused = panes?.firstOrNull?.term;
    }
    if (panes?.any((pane) => pane.term == _zoomed) != true) _zoomed = null;
  }

  Future<void> _loadBranch() async {
    final space = _space;
    if (space == null ||
        _loadedBranchSpace == space.id ||
        _machine.phase != ConnectionPhase.live) {
      return;
    }
    _loadedBranchSpace = space.id;
    String? branch;
    try {
      final result = await _machine.call('git.status', {'path': space.path});
      branch = result['branch'] as String?;
    } on Exception {
      // A space is also allowed to refer to a regular folder.
    }
    if (mounted && _space?.id == space.id) setState(() => _branch = branch);
  }

  void _chooseSpace(String id) {
    if (id != _space?.id) {
      _intel?.locations.clear();
      _intel?.quickOpen.clear();
      _searchSeed = '';
      _inbox = null;
    }
    setState(() {
      _spaceId = id;
      _focused = _tab?.root.panes.firstOrNull?.term;
      _zoomed = null;
      _branch = null;
    });
    _updateIntelligence();
    unawaited(_loadBranch());
  }

  void _chooseTab(String id, {int? term}) {
    final space = _space;
    if (space == null) return;
    _editorTabs?.activate(space.id, null);
    setState(() {
      _tabBySpace[space.id] = id;
      _focused = term ?? _tab?.root.panes.firstOrNull?.term;
      _zoomed = null;
    });
    if (_focused case final int focused) _requestPaneFocus(focused);
  }

  void _requestPaneFocus(int id) {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _focused == id) _focusNodes[id]?.requestFocus();
    });
  }

  Future<void> _chooseAgent(int id) async {
    for (final space in _machine.layout.spaces) {
      final tab = space.tabs
          .where((tab) => tab.root.panes.any((pane) => pane.term == id))
          .firstOrNull;
      if (tab != null) {
        if (_space?.id != space.id) _chooseSpace(space.id);
        _chooseTab(tab.id, term: id);
        return;
      }
    }
    final space = _space;
    if (space == null) {
      await _newSpace();
      if (!mounted || _space == null) return;
      await _chooseAgent(id);
      return;
    }
    final tabId = newLayoutId();
    await _runAction(() async {
      await _editor.apply(addTab(space.id, term: id, id: tabId));
      if (mounted) _chooseTab(tabId, term: id);
    });
  }

  Future<void> _newSpace() async {
    final path = await showDialog<String>(
      context: context,
      animationStyle: AnimationStyle.noAnimation,
      builder: (_) => _NewSpaceDialog(local: widget.local),
    );
    if (path == null || !mounted) return;
    final id = newLayoutId();
    final name =
        path.split('/').where((part) => part.isNotEmpty).lastOrNull ?? path;
    await _runAction(() async {
      await _editor.apply(addSpace(path, name, id: id));
      if (mounted) _chooseSpace(id);
    });
  }

  Future<void> _newTab() async {
    final space = _space;
    if (space == null) return;
    final tabId = newLayoutId();
    await _openTerminal(
      space,
      tabId,
      (id) => addTab(space.id, term: id, id: tabId),
    );
  }

  Future<int> _newTerminal(Space space, ActionKey key) async {
    final shell = widget.local
        ? Platform.environment['SHELL'] ?? '/bin/sh'
        : '/bin/sh';
    try {
      final response = await callOnceJson(
        _machine.call,
        'term.run_idempotent',
        (_) => {
          'request_id': key.requestId,
          'reconcile_registration': true,
          'argv': [shell, '-l'],
          'cwd': space.path,
          'env': [
            ['TERM', 'xterm-256color'],
          ],
          'cols': 80,
          'rows': 24,
        },
        key: key,
      );
      return response['id'] as int;
    } on RpcFailure catch (error) {
      final data = error.data;
      if (error.message == 'request_unconfirmed' &&
          data is JsonObject &&
          data['terminal'] is int) {
        final id = data['terminal'] as int;
        await _machine.refreshTerm(id);
        if (_machine.terms[id]?.state == TermState.running) return id;
      }
      rethrow;
    }
  }

  Future<void> _openTerminal(
    Space space,
    String tabId,
    LayoutEdit Function(int) edit,
  ) {
    final action = TerminalLayoutAction();
    final machine = _machine;
    int? launched;
    return _runTerminalAction(() async {
      final id = launched ??= await _newTerminal(space, action.key);
      if (!mounted || !identical(machine, _machine)) return;
      try {
        await _editor.applyTerminal(edit(id), action, terminal: id);
      } on LayoutConflict {
        await _discardUnplaced(id);
        rethrow;
      } on StateError {
        await _discardUnplaced(id);
        rethrow;
      } on RpcFailure catch (error) {
        if (error.code == -32602 || error.code == -32601) {
          await _discardUnplaced(id);
        }
        rethrow;
      }
      if (mounted) _chooseTab(tabId, term: id);
      await _machine.refreshTerm(id);
    });
  }

  Future<void> _discardUnplaced(int id) async {
    final latest = Layout.fromJson(await _machine.call('layout.get'));
    final referenced = latest.spaces
        .expand((space) => space.tabs)
        .expand((tab) => tab.root.panes)
        .any((pane) => pane.term == id);
    if (!referenced) await _closeTerminal(id);
  }

  Future<void> _split(
    Space space,
    LayoutTab tab,
    List<int> path,
    int? expectedTerm,
    SplitDir direction,
  ) => _openTerminal(
    space,
    tab.id,
    (id) => splitPane(
      tab.id,
      path,
      direction,
      expectedTerm: expectedTerm,
      originalRoot: tab.root,
      newTerm: id,
    ),
  );

  Future<void> _rename(LayoutTab tab) async {
    final updated = await showDialog<String>(
      context: context,
      animationStyle: AnimationStyle.noAnimation,
      builder: (_) => _RenameDialog(name: tabTitle(_l10n, tab, _machine.terms)),
    );
    if (updated == null || !mounted) return;
    await _apply(renameTab(tab.id, updated));
  }

  Future<void> _close(LayoutTab tab, {List<int>? path}) async {
    final pane = path == null ? null : tab.root.paneAt(path);
    if (path != null && pane == null) return;
    final confirmed = await showDialog<bool>(
      context: context,
      animationStyle: AnimationStyle.noAnimation,
      builder: (context) {
        final l10n = AppLocalizations.of(context);
        final label = pane == null ? l10n.d1_tab_close : l10n.d1_pane_close;
        return AlertDialog(
          title: Text(label),
          content: Text(l10n.d1_close_confirm),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(context, false),
              child: Text(l10n.d1_cancel),
            ),
            FilledButton(
              onPressed: () => Navigator.pop(context, true),
              child: Text(label),
            ),
          ],
        );
      },
    );
    if (confirmed != true || !mounted) return;
    final action = TerminalLayoutAction();
    await _runTerminalAction(() async {
      final pending = await _editor.applyTerminal(
        path == null
            ? closeTab(tab.id)
            : closePane(
                tab.id,
                path,
                expectedTerm: pane?.term,
                originalRoot: tab.root,
              ),
        action,
      );
      if (mounted && pending.isNotEmpty) {
        _toast(_l10n.d1_close_pending, kind: ToastKind.warning);
      }
    });
  }

  Future<void> Function()? _retryTerminalAction;
  bool _terminalActionRunning = false;

  Future<void> _runTerminalAction(Future<void> Function() action) async {
    if (_terminalActionRunning) return;
    final attempt = _retryTerminalAction ?? action;
    _retryTerminalAction = null;
    _terminalActionRunning = true;
    try {
      await _runAction(() async {
        try {
          await attempt();
        } on RpcFailure catch (error) {
          if (error.code != -32004 && error.message != 'request_unconfirmed') {
            rethrow;
          }
          _retryTerminalAction = attempt;
          if (_machine.phase == ConnectionPhase.live) rethrow;
        }
      });
    } finally {
      _terminalActionRunning = false;
    }
  }

  Future<void> _closeTerminal(int id) async {
    final term = _machine.terms[id];
    if (term?.state != TermState.exited) {
      // Match the Unix CLI's terminal close signal for interactive shells.
      const hangupSignal = 1;
      await _machine.call('kill', {'id': id, 'signal': hangupSignal});
      final result = await _machine.call('term.wait', {
        'id': id,
        'for': 'exit',
        'timeout_ms': 2000,
      });
      if (result['satisfied'] != true) {
        throw StateError('Terminal did not exit');
      }
    }
    await _machine.call('rm', {'id': id});
    await _machine.refreshTerm(id);
  }

  Future<void> _apply(LayoutEdit edit) => _runAction(() async {
    await _editor.apply(edit);
  });

  Future<void> _runAction(Future<void> Function() action) async {
    try {
      await action();
    } on LayoutConflict {
      if (mounted) _toast(_l10n.d1_layout_conflict, kind: ToastKind.warning);
    } on Object {
      if (mounted) _toast(_l10n.d1_operation_failed, kind: ToastKind.error);
    }
  }

  void _showScmNotice(ScmNotice notice) {
    final (title, body, kind) = scmToast(_l10n, notice);
    _toast(title, body: body, kind: kind);
  }

  void _toast(
    String title, {
    String? body,
    int? term,
    ToastKind kind = ToastKind.info,
  }) {
    final toast = ToastNotice(
      id: _nextToast++,
      title: title,
      body: body,
      term: term,
      kind: kind,
    );
    if (_notices.length >= 4) _dismissToast(_notices.first.id);
    setState(() => _notices.add(toast));
    _noticeTimers[toast.id] = Timer(
      toast.duration,
      () => _dismissToast(toast.id),
    );
  }

  void _dismissToast(int id) {
    _noticeTimers.remove(id)?.cancel();
    if (mounted) {
      setState(() => _notices.removeWhere((toast) => toast.id == id));
    }
  }

  Future<void> _reclaim(int id, SizeMode mode) => _runAction(() async {
    await _machine.call('term.size.reclaim', {'id': id});
    await _machine.refreshTerm(id);
    if (mounted) {
      _toast(
        mode == SizeMode.phoneDriving
            ? _l10n.d1_strip_take_back_done
            : _l10n.d1_strip_restore_done,
        kind: ToastKind.success,
      );
    }
  });

  Future<void> _restoreAll() => _runAction(() async {
    final result = await _machine.call('term.size.restore_all');
    for (final id in (result['ids'] as List<dynamic>? ?? []).whereType<int>()) {
      await _machine.refreshTerm(id);
    }
    if (mounted) {
      _toast(_l10n.d1_strip_restore_all_done, kind: ToastKind.success);
    }
  });

  void _openPendingWikiBatch() {
    final batch = _pendingWikiBatch;
    if (batch != null && _machine.phase == ConnectionPhase.live) {
      _pendingWikiBatch = null;
      openInbox(batch: batch);
    }
  }

  void openInbox({InboxTab tab = InboxTab.inbox, int? item, int? batch}) {
    FocusManager.instance.primaryFocus?.unfocus();
    setState(() {
      _inbox = InboxView(
        key: UniqueKey(),
        machine: _machine,
        initial: tab,
        openItem: item,
        openBatch: batch,
        appDir: widget.appDir,
        wikiMachineId: widget.wikiMachineId,
        onReviewOnMachine: widget.onReviewOnMachine,
        onPairCurator: widget.onPairCurator,
        onClose: _closeInbox,
      );
    });
  }

  void _closeInbox() {
    setState(() => _inbox = null);
    if (_focused case final int id) _requestPaneFocus(id);
  }

  KeyEventResult _onShortcut(KeyEvent event) {
    if (_inbox != null &&
        !_popupOpen &&
        (ModalRoute.of(context)?.isCurrent ?? true) &&
        event is KeyDownEvent &&
        event.logicalKey == LogicalKeyboardKey.escape) {
      _closeInbox();
      return KeyEventResult.handled;
    }
    if (event.logicalKey != LogicalKeyboardKey.keyP ||
        (event is! KeyDownEvent && event is! KeyRepeatEvent)) {
      return KeyEventResult.ignored;
    }
    final keys = HardwareKeyboard.instance;
    final mac = defaultTargetPlatform == TargetPlatform.macOS;
    final appropriateModifier = mac
        ? keys.isMetaPressed && !keys.isControlPressed
        : keys.isControlPressed && !keys.isMetaPressed;
    if (!keys.isShiftPressed || keys.isAltPressed || !appropriateModifier) {
      return KeyEventResult.ignored;
    }
    if (event is KeyDownEvent) unawaited(_showPalette());
    return KeyEventResult.handled;
  }

  Future<void> _showPalette() async {
    if (_popupOpen || !mounted) return;
    _popupOpen = true;
    final previous = FocusManager.instance.primaryFocus;
    final result = await showDesktopPopup<PaletteEntry>(
      context,
      (context) => CommandPalette(
        entries: _paletteEntries(),
        onClose: () => Navigator.pop(context),
        onSelected: (entry) => Navigator.pop(context, entry),
      ),
    );
    _popupOpen = false;
    if (!mounted) return;
    if (result == null) {
      if (previous?.context != null) previous?.requestFocus();
      return;
    }
    if (result.id case final String id) {
      _recentCommands.remove(id);
      _recentCommands.insert(0, id);
      if (_recentCommands.length > 10) _recentCommands.removeLast();
    }
    await result.action();
  }

  List<PaletteEntry> _paletteEntries() {
    final terms = _machine.terms;
    final spaces = _machine.layout.spaces;
    final rows = [
      for (final space in spaces) ...[
        for (final tab in space.tabs) ...[
          PaletteEntry(
            id: 'tab:${tab.id}',
            group: PaletteGroup.tab,
            title: tabTitle(_l10n, tab, terms),
            action: () => _openTabIn(space, tab),
          ),
          for (final pane in tab.root.panes.where((pane) => pane.term != null))
            PaletteEntry(
              id: 'pane:${tab.id}:${pane.term}',
              group: PaletteGroup.pane,
              title: terminalTitle(_l10n, terms[pane.term]),
              action: () => _openTabIn(space, tab, term: pane.term),
            ),
        ],
        PaletteEntry(
          id: 'space:${space.id}',
          group: PaletteGroup.space,
          title: space.name,
          action: () => _chooseSpace(space.id),
        ),
      ],
      for (final agent in groupAgents(
        terms.values,
        _pinned,
      ).expand((group) => group.terms))
        PaletteEntry(
          id: 'agent:${agent.id}',
          group: PaletteGroup.agent,
          title: terminalTitle(_l10n, agent),
          action: () => _chooseAgent(agent.id),
        ),
      PaletteEntry(
        id: 'window',
        group: PaletteGroup.window,
        title: 'Krill',
        action: () {
          if (_focused case final int id) _requestPaneFocus(id);
        },
      ),
      for (final command in _intel?.activePane?.commands ?? const [])
        PaletteEntry(
          id: 'editor:${command.id}',
          group: PaletteGroup.editor,
          title: command.label,
          hint: command.hint,
          action: () {
            _intel?.activePane?.commands
                .where((candidate) => candidate.id == command.id)
                .firstOrNull
                ?.run();
          },
        ),
      if (widget.local)
        PaletteEntry(
          id: 'editor:recover',
          group: PaletteGroup.editor,
          title: _l10n.editor_recovery_title,
          action: () => showEditorRecovery(context, _machine.call),
        ),
      PaletteEntry(
        id: 'inbox',
        group: PaletteGroup.app,
        title: _l10n.inbox_open,
        action: openInbox,
      ),
      PaletteEntry(
        id: 'wiki',
        group: PaletteGroup.app,
        title: _l10n.inbox_open_wiki,
        action: () => openInbox(tab: InboxTab.wiki),
      ),
      PaletteEntry(
        id: 'goto',
        group: PaletteGroup.app,
        title: _l10n.d2_cmd_goto,
        action: _showGoTo,
      ),
      PaletteEntry(
        id: 'sidebar',
        group: PaletteGroup.app,
        title: _l10n.d2_cmd_goto_sidebar,
        action: _searchFocus.requestFocus,
      ),
      PaletteEntry(
        id: 'tabbar',
        group: PaletteGroup.app,
        title: _l10n.d2_cmd_goto_tabbar,
        action: _tabFocus.requestFocus,
      ),
      PaletteEntry(
        id: 'panel',
        group: PaletteGroup.app,
        title: _l10n.d2_cmd_goto_panel,
        action: _focusSidePanel,
      ),
    ];
    final known = {for (final entry in rows) entry.id: entry};
    return [
      for (final id in _recentCommands)
        if (known[id] case final PaletteEntry entry)
          PaletteEntry(
            id: id,
            group: PaletteGroup.recent,
            title: entry.title,
            hint: entry.hint,
            action: entry.action,
          ),
      ...rows,
    ];
  }

  void _openTabIn(Space space, LayoutTab tab, {int? term}) {
    if (_space?.id != space.id) _chooseSpace(space.id);
    _chooseTab(tab.id, term: term);
  }

  void _focusSidePanel() {
    final space = _space;
    if (space == null) return;
    setState(
      () => _openPanels.putIfAbsent(
        space.id,
        () => _lastPanels[space.id] ?? DesktopPanelKind.files,
      ),
    );
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _space?.id == space.id) _panelFocus.requestFocus();
    });
  }

  void _togglePanel(Space space, DesktopPanelKind kind) => setState(() {
    if (kind == DesktopPanelKind.search) _searchSeed = '';
    if (_openPanels[space.id] == kind) {
      _openPanels.remove(space.id);
    } else {
      _openPanels[space.id] = kind;
      _lastPanels[space.id] = kind;
    }
  });

  void _showEditorPanel(DesktopPanelKind kind) {
    final space = _space;
    if (!mounted || space == null) return;
    setState(() {
      _openPanels[space.id] = kind;
      _lastPanels[space.id] = kind;
    });
  }

  void _showSearch(String seed) {
    _searchSeed = seed;
    _searchReveal++;
    _showEditorPanel(DesktopPanelKind.search);
  }

  Future<void> _runEditorTarget(RunTarget target) async {
    final space = _space;
    if (space == null) return;
    try {
      await launchRunTarget(
        target: target,
        space: space,
        call: _machine.call,
        layout: _editor,
        onActivate: (id) {
          if (mounted && _space?.id == space.id) _chooseTab(id);
        },
        onConflict: () {
          if (mounted) {
            _toast(_l10n.editor_run_layout_conflict, kind: ToastKind.warning);
          }
        },
      );
    } catch (_) {
      if (mounted) _toast(_l10n.d1_operation_failed, kind: ToastKind.error);
    }
  }

  Widget _workspaceSearch(
    BuildContext context,
    Space space,
    DesktopIntelSession intel,
  ) {
    IntelDocument? openDoc(String path) {
      final doc = _editorTabs?.registry.openDocument(path);
      return doc == null ? null : EditorDocumentIntel(doc, intel.bridge);
    }

    final navigator = DesktopNavigator(context);
    return SearchView(
      key: ValueKey('search-${space.id}-$_searchReveal'),
      root: space.path,
      call: _machine.call,
      events: _machine.rawEvents,
      bridge: intel.bridge,
      initialQuery: _searchSeed,
      online: _machine.phase == ConnectionPhase.live,
      openDoc: openDoc,
      onOpen: (path, at) {
        unawaited(
          navigator.open(path, at: at).catchError((Object error) {
            if (!context.mounted) return;
            _toast(
              EditorErrors.code(error) == EditorErrors.fsForbidden
                  ? _l10n.editor_location_forbidden
                  : _l10n.d1_operation_failed,
              kind: ToastKind.warning,
            );
          }),
        );
      },
      applier: EditApplier(
        bridge: intel.bridge,
        call: _machine.call,
        newKey: nextEditKey,
        openDoc: openDoc,
        preview: (request) => showEditPreview(context, request),
      ),
    );
  }

  Future<void> _showGoTo() async {
    if (_popupOpen || !mounted) return;
    _popupOpen = true;
    await showDesktopPopup<void>(
      context,
      (context) => GoToPicker(
        destinations: _goToDestinations(),
        onClose: () => Navigator.pop(context),
        onNewSpace: _newSpace,
        onNewTab: _space == null ? null : _newTab,
      ),
    );
    _popupOpen = false;
  }

  List<GoToDestination> _goToDestinations() {
    final terms = _machine.terms;
    final spaces = _machine.layout.spaces;
    final placed = <int>{};
    final destinations = <GoToDestination>[
      for (final space in spaces) ...[
        if (space.tabs.isEmpty)
          GoToDestination(
            spaceId: space.id,
            space: space.name,
            title: space.name,
            status: AgentStatus.idle,
            onSelect: () => _chooseSpace(space.id),
          ),
        for (final tab in space.tabs) ..._goToTab(space, tab, terms, placed),
      ],
    ];
    for (final term in terms.values) {
      if (term.agent == null || placed.contains(term.id)) continue;
      final space = _space;
      if (space == null) continue;
      destinations.add(
        GoToDestination(
          spaceId: space.id,
          space: space.name,
          title: terminalTitle(_l10n, term),
          status: term.status ?? AgentStatus.idle,
          agent: term.agent,
          onSelect: () => _chooseAgent(term.id),
        ),
      );
    }
    return destinations;
  }

  Iterable<GoToDestination> _goToTab(
    Space space,
    LayoutTab tab,
    Map<int, TermInfo> terms,
    Set<int> placed,
  ) sync* {
    final title = tabTitle(_l10n, tab, terms);
    final status = tabStatus(tab, terms) ?? AgentStatus.idle;
    final owners = tab.root.panes
        .map((pane) => terms[pane.term])
        .whereType<TermInfo>()
        .toList();
    final target =
        owners.where((term) => term.status == status).firstOrNull ??
        owners.firstOrNull;
    yield GoToDestination(
      spaceId: space.id,
      space: space.name,
      title: title,
      status: status,
      agent: target?.agent,
      onSelect: () => _openTabIn(space, tab, term: target?.id),
    );
    for (final term in owners) {
      if (term.agent == null || !placed.add(term.id)) continue;
      final name = terminalTitle(_l10n, term);
      if (name != title) {
        yield GoToDestination(
          spaceId: space.id,
          space: space.name,
          title: name,
          status: term.status ?? AgentStatus.idle,
          agent: term.agent,
          onSelect: () => _openTabIn(space, tab, term: term.id),
        );
      }
    }
  }

  Widget _pane(
    Space space,
    LayoutTab tab,
    Map<int, TermInfo> terms,
    int? id,
    List<int> path,
  ) {
    final term = terms[id];
    final focus = id == null
        ? null
        : _focusNodes.putIfAbsent(id, FocusNode.new);
    final unique =
        id != null &&
        tab.root.panes.where((pane) => pane.term == id).length == 1;
    final focused = _focused ?? tab.root.panes.firstOrNull?.term;
    return PaneFrame(
      key: unique ? _paneKeys.putIfAbsent(id, GlobalKey.new) : null,
      term: term,
      session: _machine.session,
      branch: _branch,
      focused: id == focused,
      focusNode: focus,
      zoomed: id != null && id == _zoomed,
      reconnecting: _machine.phase == ConnectionPhase.reconnecting,
      onFocus: () {
        if (_focused != id) setState(() => _focused = id);
        if (id != null && focus?.hasFocus != true) _requestPaneFocus(id);
      },
      onSplit: (dir) => _split(space, tab, path, id, dir),
      onClose: () => _close(tab, path: path),
      onZoom: () => setState(() => _zoomed = _zoomed == id ? null : id),
      onReclaim: () => id == null
          ? Future.value()
          : _reclaim(id, term?.size.mode ?? SizeMode.desktop),
      onRestoreAll: _restoreAll,
    );
  }

  Widget _sidebar(Space? active, Map<int, TermInfo> terms, bool rail) {
    final spaces = _machine.layout.spaces;
    final footer = widget.footer?.call(rail) ?? const SizedBox.shrink();
    if (rail) {
      return DesktopRail(
        spaces: spaces,
        selected: active?.id,
        terms: terms,
        footer: footer,
        onChooseSpace: _chooseSpace,
        inboxCount: _machine.inboxBadge?.open ?? 0,
        onInbox: openInbox,
        searchFocus: _searchFocus,
        onSearch: _showPalette,
        onGoTo: _showGoTo,
        onExpand: () => setState(() {
          _collapsed = false;
          _expandNarrow = true;
          _sidebarWidth = KrillSizes.sidebar;
        }),
      );
    }
    return DesktopSidebar(
      width: _sidebarWidth,
      spaces: spaces,
      selected: active?.id,
      groups: groupAgents(terms.values, _pinned),
      footer: footer,
      branch: _branch,
      onChooseSpace: _chooseSpace,
      inboxCount: _machine.inboxBadge?.open ?? 0,
      onInbox: openInbox,
      onChooseAgent: _chooseAgent,
      onNewSpace: _newSpace,
      searchFocus: _searchFocus,
      onSearch: _showPalette,
      onGoTo: _showGoTo,
      onPin: (id) => setState(() {
        if (!_pinned.remove(id)) _pinned.add(id);
      }),
      onResize: (delta) => setState(
        () => _sidebarWidth = (_sidebarWidth + delta).clamp(
          KrillSizes.sidebarMin,
          KrillSizes.sidebarMax,
        ),
      ),
      onCollapse: () => setState(() {
        _collapsed = true;
        _expandNarrow = false;
      }),
    );
  }

  @override
  void dispose() {
    _intel?.dispose();
    _detachEditors(owned: widget.editorSession == null);
    _machine.removeListener(_changed);
    FocusManager.instance.removeEarlyKeyEventHandler(_onShortcut);
    _searchFocus.dispose();
    _tabFocus.dispose();
    _panelFocus.dispose();
    for (final focus in _focusNodes.values) {
      focus.dispose();
    }
    for (final timer in _noticeTimers.values) {
      timer.cancel();
    }
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final space = _space;
    final tab = _tab;
    final terms = _machine.terms;
    return EditorTabsScope(
      tabs: _editorTabs,
      openTabs: _openEditorTabs,
      spaceId: space?.id,
      intelligence: _intel,
      child: Scaffold(
        body: LayoutBuilder(
          builder: (context, constraints) {
            final narrow =
                constraints.maxWidth <= KrillSizes.desktopNarrow &&
                !_expandNarrow;
            final rail =
                _collapsed ||
                narrow ||
                _sidebarWidth < KrillSizes.sidebarRailThreshold;
            return Stack(
              fit: StackFit.expand,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    _sidebar(space, terms, rail),
                    Expanded(child: _workColumn(space, tab, terms)),
                  ],
                ),
                if (_notices.isNotEmpty)
                  Positioned(
                    right: KrillSpace.toastInset,
                    bottom: KrillSpace.toastInset,
                    child: DesktopToasts(
                      notices: _notices,
                      onDismiss: _dismissToast,
                      onActivate: _chooseAgent,
                    ),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }

  Widget _workColumn(
    Space? space,
    LayoutTab? tab,
    Map<int, TermInfo> terms,
  ) => LayoutBuilder(
    builder: (context, constraints) {
      final tabs = _editorTabs;
      final editor = space == null ? null : tabs?.activeTab(space.id);
      final remembered = _openPanels[space?.id];
      final kind =
          remembered?.isEditorPanel == true &&
              (editor?.doc == null || _machine.phase != ConnectionPhase.live)
          ? null
          : remembered;
      final remaining = constraints.maxWidth - KrillSizes.panelMin;
      final width = _panelWidth.clamp(
        0.0,
        remaining.clamp(0.0, KrillSizes.panelMax),
      );
      final tabRow = DesktopTabRow(
        tabs: space?.tabs ?? const [],
        terms: terms,
        active: editor == null ? tab?.id : null,
        editorTabs: space == null
            ? const []
            : tabs?.tabsOf(space.id) ?? const [],
        activeEditor: editor?.id,
        showProblems: editor?.doc != null && _intel != null,
        onEditorSelect: space == null || tabs == null
            ? null
            : (id) => tabs.activate(space.id, id),
        onEditorClose: space == null || tabs == null
            ? null
            : (id) => unawaited(tabs.close(space.id, id)),
        onEditorSplit: space == null || tabs == null
            ? null
            : (id, direction) => tabs.split(space.id, id, direction),
        onSelect: _chooseTab,
        onRename: _rename,
        onClose: _close,
        focusNode: _tabFocus,
        onNewTab: space == null ? null : _newTab,
        panel: kind,
        onPanel: space == null ? null : (kind) => _togglePanel(space, kind),
        onReorder: (id, newIndex) {
          if (space != null) {
            unawaited(_apply(moveTab(space.id, id, newIndex)));
          }
        },
      );
      final workContent = editor == null || space == null || tabs == null
          ? _workArea(space, tab, terms)
          : EditorTabView(
              key: ValueKey(editor.id),
              tab: editor,
              machine: _machine,
              space: space,
              gitRoot: _changeRoots[space.id],
              onGitLogConflict: () => setState(() {
                _openPanels[space.id] = DesktopPanelKind.changes;
                _lastPanels[space.id] = DesktopPanelKind.changes;
                _panelRefresh++;
              }),
              onStage: () => setState(() => _panelRefresh++),
              commentTargetBySpace: tabs.commentTargetBySpace,
              onCommentFeedback: (result) {
                final message = commentSendMessage(_l10n, result);
                if (message != null) {
                  _toast(message, kind: ToastKind.error);
                }
              },
              onSave: () => unawaited(_saveEditor(editor)),
              onCompareDisk: () => unawaited(_compareEditor(editor)),
              onClose: () => unawaited(tabs.close(space.id, editor.id)),
            );
      final work = Expanded(
        child: Stack(
          fit: StackFit.expand,
          children: [
            Offstage(
              offstage: _inbox != null,
              child: ExcludeFocus(
                excluding: _inbox != null,
                child: workContent,
              ),
            ),
            if (_inbox case final inbox?)
              FocusScope(autofocus: true, child: inbox),
          ],
        ),
      );
      final panel =
          space != null && kind != null && width >= KrillSizes.panelMin
          ? SizedBox(
              width: width,
              child: SidePanel(
                key: ValueKey('${space.id}:${kind.name}'),
                kind: kind,
                space: space,
                call: _machine.call,
                rpc: _machine.rpc,
                branch: _branch,
                firstFocus: _panelFocus,
                refresh: _panelRefresh,
                events: _machine.events,
                reconnected: _machine.reconnected,
                onScmNotice: _showScmNotice,
                editorBody: switch ((kind, _intel)) {
                  (DesktopPanelKind.search, final intel?) => _workspaceSearch(
                    context,
                    space,
                    intel,
                  ),
                  (DesktopPanelKind.problems, final intel?) => ProblemsView(
                    diagnostics: intel.diagnostics,
                    path: editor?.doc?.path,
                    onNavigate: (at) => intel.activePane?.reveal(at),
                  ),
                  (DesktopPanelKind.references, final intel?) => LocationsView(
                    model: intel.locations,
                    onOpen: (hit) {
                      final pane = intel.activePane;
                      if (pane != null) unawaited(pane.navigation.open(hit));
                    },
                  ),
                  (DesktopPanelKind.hierarchy, final intel?)
                      when intel.activePane != null =>
                    HierarchyView(
                      model: intel.activePane!.hierarchy,
                      onOpen: intel.activePane!.openHierarchyItem,
                    ),
                  _ => null,
                },
                onOpenFile: (path) =>
                    unawaited(_openEditorTabs().open(space.id, FileTab(path))),
                onOpenChange: (path) => unawaited(
                  _openEditorTabs().open(
                    space.id,
                    DiffTab(
                      resolveEditorPath(
                        _changeRoots[space.id] ?? space.path,
                        path,
                      ),
                    ),
                  ),
                ),
                onGitRoot: (root) => _changeRoots[space.id] = root,
                onOpenLog: () {
                  if (_changeRoots[space.id] case final root?) {
                    unawaited(
                      _openEditorTabs().open(space.id, GitLogTab(root)),
                    );
                  }
                },
                onClose: () => _togglePanel(space, kind),
                onResize: (delta) => setState(
                  () => _panelWidth = (width + delta).clamp(
                    KrillSizes.panelMin,
                    KrillSizes.panelMax,
                  ),
                ),
              ),
            )
          : null;
      if (currentDesktopPlatform() == DesktopPlatform.windows) {
        return Column(
          children: [
            tabRow,
            Expanded(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [work, ?panel],
              ),
            ),
          ],
        );
      }
      return Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Expanded(child: Column(children: [tabRow, work])),
          ?panel,
        ],
      );
    },
  );

  Widget _workArea(Space? space, LayoutTab? tab, Map<int, TermInfo> terms) {
    if (space != null && tab != null) {
      return Sheet(
        root: tab.root,
        zoomed: _zoomed,
        paneBuilder: (id, path) => _pane(space, tab, terms, id, path),
        onRatioChanged: (path, ratio) => _apply(setRatio(tab.id, path, ratio)),
      );
    }
    if (_machine.phase != ConnectionPhase.live) {
      return Center(
        child: Text(
          _machine.lastError.toString().contains('protocol mismatch')
              ? _l10n.d1_protocol_mismatch
              : _l10n.conn_connecting,
          style: KrillType.uiMeta,
        ),
      );
    }
    if (space != null) {
      return Center(
        child: TextButton(onPressed: _newTab, child: Text(_l10n.d1_tab_new)),
      );
    }
    return Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        spacing: KrillSpace.paneGap,
        children: [
          Text(_l10n.d1_empty_space_title, style: KrillType.uiTitle),
          Text(
            _l10n.d1_empty_space_body,
            style: KrillType.uiMeta,
            textAlign: TextAlign.center,
          ),
          FilledButton(
            onPressed: _newSpace,
            child: Text(_l10n.d1_empty_space_action),
          ),
        ],
      ),
    );
  }
}

class _NewSpaceDialog extends StatefulWidget {
  const _NewSpaceDialog({required this.local});

  final bool local;

  @override
  State<_NewSpaceDialog> createState() => _NewSpaceDialogState();
}

class _NewSpaceDialogState extends State<_NewSpaceDialog> {
  final _path = TextEditingController();

  Future<void> _pickFolder() async {
    final path = await const MethodChannel('krill/desktop')
        .invokeMethod<String>('pickFolder');
    if (path != null && mounted) setState(() => _path.text = path);
  }

  void _submit() {
    final path = _path.text.trim();
    if (path.startsWith('/')) Navigator.pop(context, path);
  }

  @override
  void dispose() {
    _path.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(l10n.d1_spaces_new),
      content: SizedBox(
        width: KrillSizes.panelSide,
        child: TextField(
          controller: _path,
          autofocus: true,
          onSubmitted: (_) => _submit(),
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(
            labelText: l10n.d1_space_path,
            suffixIcon: widget.local && Platform.isMacOS
                ? IconButton(
                    tooltip: l10n.d1_space_pick_folder,
                    onPressed: _pickFolder,
                    icon: const Icon(Icons.folder_open),
                  )
                : null,
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.d1_cancel),
        ),
        FilledButton(
          onPressed: _path.text.trim().startsWith('/') ? _submit : null,
          child: Text(l10n.d1_spaces_new),
        ),
      ],
    );
  }
}

class _RenameDialog extends StatefulWidget {
  const _RenameDialog({required this.name});

  final String name;

  @override
  State<_RenameDialog> createState() => _RenameDialogState();
}

class _RenameDialogState extends State<_RenameDialog> {
  late final _title = TextEditingController(text: widget.name);

  @override
  void dispose() {
    _title.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(l10n.d1_tab_rename),
      content: TextField(
        controller: _title,
        autofocus: true,
        onSubmitted: (value) => Navigator.pop(context, value),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.d1_cancel),
        ),
        FilledButton(
          onPressed: () => Navigator.pop(context, _title.text),
          child: Text(l10n.d1_tab_rename),
        ),
      ],
    );
  }
}
