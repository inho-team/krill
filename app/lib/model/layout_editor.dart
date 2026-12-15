import 'dart:convert';
import 'dart:math';

import 'action_key.dart';
import 'protocol.dart';

typedef LayoutEdit = Layout Function(Layout current);

class LayoutConflict implements Exception {
  const LayoutConflict();
}

class TerminalLayoutAction {
  final key = ActionKey();
  JsonObject? _request;
}

class LayoutEditor {
  const LayoutEditor({required this.current, required this.call, this.onSaved});

  final Layout Function() current;
  final JsonRpc call;
  final void Function(Layout)? onSaved;

  Future<Layout> apply(LayoutEdit edit) => _apply((base) => _save(base, edit));

  Future<List<int>> applyTerminal(
    LayoutEdit edit,
    TerminalLayoutAction action, {
    int? terminal,
  }) async {
    var pending = <int>[];
    await _apply((base) async {
      final request = action._request ??= {
        'request_id': action.key.requestId,
        'terminal': ?terminal,
        'expect_rev': base.rev,
        'spaces': edit(base).spaces.map((space) => space.toJson()).toList(),
      };
      final JsonObject response;
      try {
        response = await callOnceJson(
          call,
          'layout.terminal_set',
          (_) => request,
          key: action.key,
        );
      } on RpcFailure catch (error) {
        if (error.code == -32009) action._request = null;
        rethrow;
      }
      pending = (response['pending_closes'] as List).cast<int>();
      final saved = Layout.fromJson(response);
      onSaved?.call(saved);
      return saved;
    });
    return pending;
  }

  Future<Layout> _apply(Future<Layout> Function(Layout) save) async {
    try {
      return await save(current());
    } on RpcFailure catch (error) {
      if (error.code != -32009) rethrow;
    }

    final latest = Layout.fromJson(await call('layout.get', const {}));
    try {
      return await save(latest);
    } on RpcFailure catch (error) {
      if (error.code == -32009) throw const LayoutConflict();
      rethrow;
    }
  }

  Future<Layout> _save(Layout base, LayoutEdit edit) async {
    final revised = edit(base);
    if (identical(revised, base)) {
      onSaved?.call(base);
      return base;
    }
    final response = await call('layout.set', {
      'expect_rev': base.rev,
      'spaces': revised.spaces.map((space) => space.toJson()).toList(),
    });
    final saved = Layout.fromJson(response);
    onSaved?.call(saved);
    return saved;
  }
}

String newLayoutId() {
  final time = DateTime.now().microsecondsSinceEpoch.toRadixString(36);
  final salt = Random.secure().nextInt(1 << 32).toRadixString(36);
  return '$time-$salt';
}

LayoutEdit addSpace(String path, String name, {String? id}) {
  final spaceId = id ?? newLayoutId();
  final title = name.trim();
  if (title.isEmpty ||
      title.runes.length > 80 ||
      utf8.encode(path).length > 4096) {
    throw StateError('Invalid space name or path');
  }
  return (layout) {
    if (layout.spaces.length >= 64) throw StateError('Too many spaces');
    return layout.withSpaces([
      ...layout.spaces,
      Space(id: spaceId, path: path, name: title),
    ]);
  };
}

LayoutEdit addTab(String spaceId, {int? term, String? id, String? title}) {
  final tab = LayoutTab(
    id: id ?? newLayoutId(),
    title: title,
    root: PaneNode(term),
  );
  return (layout) => _editSpace(layout, spaceId, (space) {
    if (space.tabs.length >= 32) throw StateError('Too many tabs');
    return space.withTabs([...space.tabs, tab]);
  });
}

LayoutEdit splitPane(
  String tabId,
  List<int> path,
  SplitDir dir, {
  required int? expectedTerm,
  Node? originalRoot,
  int? newTerm,
}) => _editPane(
  tabId,
  path,
  expectedTerm,
  originalRoot,
  (pane) => SplitNode(dir: dir, a: pane, b: PaneNode(newTerm)),
);

LayoutEdit closePane(
  String tabId,
  List<int> path, {
  required int? expectedTerm,
  Node? originalRoot,
}) => _editPane(tabId, path, expectedTerm, originalRoot, (_) => null);

LayoutEdit _editPane(
  String tabId,
  List<int> path,
  int? expectedTerm,
  Node? originalRoot,
  Node? Function(PaneNode) change,
) {
  final originalPath = List<int>.unmodifiable(path);
  return (layout) => _editTab(layout, tabId, (tab) {
    var target = originalPath;
    if (expectedTerm case final id?) {
      if (tab.root.paneAt(target)?.term != id) {
        target = tab.root.panePath(id) ?? (throw const LayoutConflict());
      }
    } else if (originalRoot == null ||
        _topology(tab.root) != _topology(originalRoot)) {
      throw const LayoutConflict();
    }

    final pane = tab.root.paneAt(target);
    if (pane == null || pane.term != expectedTerm) {
      throw const LayoutConflict();
    }
    final root = _replaceAt(tab.root, target, 0, change(pane));
    if (root == null) return null;
    if (root.depth > 8 || root.panes.length > 16) {
      throw StateError('Too many pane splits');
    }
    return tab.withRoot(root);
  });
}

Object? _topology(Node node) => switch (node) {
  PaneNode(:final term) => term,
  SplitNode(:final dir, :final a, :final b) => (
    dir,
    _topology(a),
    _topology(b),
  ),
};

LayoutEdit closeTab(String tabId, {void Function(LayoutTab)? onClosing}) =>
    (layout) => _editTab(layout, tabId, (tab) {
      onClosing?.call(tab);
      return null;
    });

LayoutEdit renameTab(String tabId, String title) {
  final name = title.trim();
  if (name.runes.length > 80) throw StateError('Tab name is too long');
  return (layout) => _editTab(
    layout,
    tabId,
    (tab) => LayoutTab(
      id: tab.id,
      title: name.isEmpty ? null : name,
      root: tab.root,
    ),
  );
}

LayoutEdit moveTab(String spaceId, String tabId, int index) =>
    (layout) => _editSpace(layout, spaceId, (space) {
      final tabs = space.tabs.toList();
      final from = tabs.indexWhere((tab) => tab.id == tabId);
      if (from < 0) throw StateError('Tab no longer exists');
      final tab = tabs.removeAt(from);
      tabs.insert(index.clamp(0, tabs.length), tab);
      return space.withTabs(tabs);
    });

LayoutEdit setRatio(String tabId, List<int> path, double ratio) =>
    (layout) => _editTab(
      layout,
      tabId,
      (tab) => tab.withRoot(_ratio(tab.root, path, 0, ratio.clamp(.1, .9))),
    );

Layout _editSpace(Layout layout, String id, Space Function(Space) change) {
  final index = layout.spaces.indexWhere((space) => space.id == id);
  if (index < 0) throw StateError('Space no longer exists');
  final spaces = layout.spaces.toList();
  spaces[index] = change(spaces[index]);
  return layout.withSpaces(spaces);
}

Layout _editTab(
  Layout layout,
  String id,
  LayoutTab? Function(LayoutTab) change,
) {
  final space = layout.spaces
      .where((space) => space.tabs.any((tab) => tab.id == id))
      .firstOrNull;
  if (space == null) throw const LayoutConflict();
  final tabs = space.tabs.toList();
  final index = tabs.indexWhere((tab) => tab.id == id);
  final revised = change(tabs[index]);
  if (revised == null) {
    tabs.removeAt(index);
  } else if (identical(revised, tabs[index])) {
    return layout;
  } else {
    tabs[index] = revised;
  }
  return _editSpace(layout, space.id, (_) => space.withTabs(tabs));
}

Node? _replaceAt(Node node, List<int> path, int depth, Node? replacement) {
  if (depth == path.length) return replacement;
  final split = node as SplitNode;
  final left = path[depth] == 0;
  final a = left ? _replaceAt(split.a, path, depth + 1, replacement) : split.a;
  final b = left ? split.b : _replaceAt(split.b, path, depth + 1, replacement);
  if (a == null || b == null) return a ?? b;
  return SplitNode(dir: split.dir, ratio: split.ratio, a: a, b: b);
}

Node _ratio(Node node, List<int> path, int depth, double ratio) {
  if (node is! SplitNode) return node;
  if (depth == path.length) {
    return SplitNode(dir: node.dir, ratio: ratio, a: node.a, b: node.b);
  }
  return SplitNode(
    dir: node.dir,
    ratio: node.ratio,
    a: path[depth] == 0 ? _ratio(node.a, path, depth + 1, ratio) : node.a,
    b: path[depth] == 1 ? _ratio(node.b, path, depth + 1, ratio) : node.b,
  );
}
