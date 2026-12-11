import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart' show GlobalKey;
import 'package:re_editor/re_editor.dart' show CodeEditorState;

import '../../model/protocol.dart';
import '../comments.dart';
import '../document.dart';
import '../registry.dart';
import 'diff_view.dart';

sealed class EditorTabKind {
  const EditorTabKind(this.path);
  final String path;
  EditorTabKind at(String path);
  Object get identity => (runtimeType, path);
  bool get _usesDocument => this is FileTab || this is DiffTab;
}

class FileTab extends EditorTabKind {
  const FileTab(super.path);
  @override
  EditorTabKind at(String path) => FileTab(path);
}

class DiffTab extends EditorTabKind {
  const DiffTab(super.path);
  @override
  EditorTabKind at(String path) => DiffTab(path);
}

class HistoryTab extends EditorTabKind {
  const HistoryTab(super.path, this.commit);
  final String commit;
  @override
  Object get identity => (runtimeType, path, commit);
  @override
  EditorTabKind at(String path) => HistoryTab(path, commit);
}

class GitLogTab extends EditorTabKind {
  const GitLogTab(super.path);

  @override
  EditorTabKind at(String path) => GitLogTab(path);
}

sealed class EditorSplit {}

class EditorLeaf extends EditorSplit {
  EditorLeaf(this.kind);
  final editorKey = GlobalKey<CodeEditorState>();
  EditorTabKind kind;
}

class EditorBranch extends EditorSplit {
  EditorBranch(this.direction, this.first, this.second);
  final SplitDir direction;
  double ratio = .5;
  EditorSplit first, second;
}

class EditorTab {
  EditorTab(this.id, this.kind) : root = EditorLeaf(kind);
  final String id;
  EditorTabKind kind;
  EditorSplit root;
  EditorDocument? doc;
  int? line, character;
  int reveal = 0;
  int _revealOrder = 0;
  DiffMode mode = DiffMode.sideBySide;
  bool showBlame = false;
  CommentDrafts? _drafts;
  CommentDrafts get drafts => _drafts ??= CommentDrafts();
}

enum EditorCloseChoice { save, discard, cancel }

class EditorTabs extends ChangeNotifier {
  EditorTabs({required this.registry}) {
    registry.onRename = renamePath;
  }
  final DocRegistry registry;
  final _tabs = <String, List<EditorTab>>{};
  final _active = <String, String>{};
  final commentTargetBySpace = <String, int>{};
  final _notices = <EditorTab, StreamSubscription<EditorNotice>>{};
  final _opening = <EditorTab, Future<void>>{};
  final _closing = <EditorTab>{};
  int _nextId = 0;
  int _nextReveal = 0;
  bool _disposed = false;

  Future<EditorCloseChoice> Function(EditorTab)? confirmClose;
  Future<bool> Function(EditorTab)? save;
  void Function(EditorNotice)? onNotice;
  void Function(Object)? onError;

  List<EditorTab> tabsOf(String spaceId) =>
      List.unmodifiable(_tabs[spaceId] ?? const []);
  bool get hasTabs => _tabs.values.any((tabs) => tabs.isNotEmpty);
  String? activeOf(String spaceId) => _active[spaceId];
  EditorTab? activeTab(String spaceId) =>
      _tabs[spaceId]?.where((tab) => tab.id == activeOf(spaceId)).firstOrNull;
  Iterable<EditorTab> get dirtyTabs => _tabs.values
      .expand((tabs) => tabs)
      .where((tab) => _ownsDirtyDocument(tab.doc));

  bool _ownsDirtyDocument(EditorDocument? doc) =>
      doc != null && doc.leasedByMe && doc.hasUnsavedChanges;

  bool _isLastView(EditorTab tab) => !_tabs.values
      .expand((tabs) => tabs)
      .any(
        (other) =>
            other != tab &&
            other.kind._usesDocument &&
            (other.doc == null
                ? registry.canonicalPath(other.kind.path) == tab.kind.path
                : identical(other.doc, tab.doc)),
      );

  void activate(String spaceId, String? id) {
    if (id == null) {
      _active.remove(spaceId);
    } else {
      _active[spaceId] = id;
    }
    _changed();
  }

  Future<void> open(
    String spaceId,
    EditorTabKind kind, {
    int? line,
    int? character,
  }) async {
    if (kind._usesDocument) kind = kind.at(registry.canonicalPath(kind.path));
    final tabs = _tabs.putIfAbsent(spaceId, () => []);
    final matching = tabs.where(
      (tab) => !_closing.contains(tab) && tab.kind.identity == kind.identity,
    );
    var tab =
        matching.where((tab) => tab.doc?.failure == null).firstOrNull ??
        matching.firstOrNull;
    if (tab == null) {
      tab = EditorTab('editor-${++_nextId}', kind);
      tabs.add(tab);
    }
    final doc = tab.doc;
    if (tab.kind._usesDocument &&
        !_opening.containsKey(tab) &&
        (doc == null || doc.failure != null)) {
      _opening[tab] = _load(spaceId, tabs, tab);
    }
    if (line != null) {
      tab.line = line;
      tab.character = character;
      tab.reveal++;
      tab._revealOrder = ++_nextReveal;
    }
    activate(spaceId, tab.id);
    await _opening[tab];
  }

  Future<void> _load(
    String spaceId,
    List<EditorTab> tabs,
    EditorTab tab,
  ) async {
    try {
      if (tab.doc != null) {
        final release = _releaseDocument(tab);
        tab.doc = null;
        await release;
        if (_disposed) return;
      }
      final doc = await registry.acquire(tab.kind.path);
      if (_disposed) {
        await registry.release(doc);
        return;
      }
      tab.kind = tab.kind.at(doc.path);
      tab.doc = doc;
      _rename(tab.root, doc.path);
      doc.addListener(_changed);
      _notices[tab] = doc.notices.listen((notice) => onNotice?.call(notice));
      if (_mergeDuplicate(spaceId, tabs, tab) case final merge?) {
        await merge;
      } else {
        _changed();
      }
    } catch (error) {
      if (!_disposed) onError?.call(error);
    } finally {
      _opening.remove(tab);
    }
  }

  Future<void>? _mergeDuplicate(
    String spaceId,
    List<EditorTab> tabs,
    EditorTab tab,
  ) {
    final doc = tab.doc;
    if (doc == null || _closing.contains(tab)) return null;
    final existing = tabs
        .where(
          (other) =>
              other != tab &&
              !_closing.contains(other) &&
              identical(other.doc, doc) &&
              other.kind.identity == tab.kind.identity,
        )
        .firstOrNull;
    if (existing == null) return null;

    final (keep, remove) = tabs.indexOf(tab) < tabs.indexOf(existing)
        ? (tab, existing)
        : (existing, tab);
    tabs.remove(remove);
    if (remove._revealOrder > keep._revealOrder) {
      keep.line = remove.line;
      keep.character = remove.character;
      keep.reveal++;
      keep._revealOrder = remove._revealOrder;
    }
    if (_active[spaceId] == remove.id) _active[spaceId] = keep.id;
    _changed();
    return _release(remove);
  }

  Future<bool> close(String spaceId, String tabId) async {
    final tabs = _tabs[spaceId];
    if (tabs == null) return false;
    final tab = tabs.where((tab) => tab.id == tabId).firstOrNull;
    if (tab == null || !_closing.add(tab)) return false;
    try {
      await _opening[tab];
      if (!tabs.contains(tab)) return true;
      final doc = tab.doc;
      if (doc != null && _ownsDirtyDocument(doc) && _isLastView(tab)) {
        switch (await confirmClose?.call(tab) ?? EditorCloseChoice.cancel) {
          case EditorCloseChoice.save:
            if (await save?.call(tab) != true) return false;
          case EditorCloseChoice.discard:
            if (doc.leasedByMe && _isLastView(tab)) {
              if (doc.recoveryRemoteText case final remote?) {
                if (!doc.resolveRecovery(remote)) return false;
              } else {
                await doc.revert();
              }
            }
          case EditorCloseChoice.cancel:
            return false;
        }
      }
      final index = tabs.indexOf(tab);
      tabs.removeAt(index);
      if (_active[spaceId] == tabId) {
        activate(
          spaceId,
          tabs.isEmpty ? null : tabs[index.clamp(0, tabs.length - 1)].id,
        );
      }
      await _release(tab);
      _changed();
      return true;
    } catch (error) {
      onError?.call(error);
      return false;
    } finally {
      _closing.remove(tab);
      // An open during confirmation may have created a second view.
      if (!_disposed && tabs.contains(tab)) {
        try {
          await _mergeDuplicate(spaceId, tabs, tab);
        } catch (error) {
          onError?.call(error);
        }
      }
    }
  }

  Future<void> _release(EditorTab tab) async {
    tab._drafts?.dispose();
    await _releaseDocument(tab);
  }

  Future<void> _releaseDocument(EditorTab tab) async {
    final doc = tab.doc;
    await _notices.remove(tab)?.cancel();
    if (doc != null) {
      doc.removeListener(_changed);
      await registry.release(doc);
    }
  }

  void split(String spaceId, String tabId, SplitDir direction) {
    final tab = _tabs[spaceId]?.where((tab) => tab.id == tabId).firstOrNull;
    if (tab == null) return;
    tab.root = EditorBranch(direction, tab.root, EditorLeaf(tab.kind));
    _changed();
  }

  void renamePath(String from, String to) {
    for (final tab in _tabs.values.expand((tabs) => tabs)) {
      if (tab.kind is! GitLogTab && tab.kind.path == from) {
        tab.kind = tab.kind.at(to);
        _rename(tab.root, to);
      }
    }
    _changed();
  }

  void _rename(EditorSplit split, String path) {
    switch (split) {
      case EditorLeaf():
        split.kind = split.kind.at(path);
      case EditorBranch():
        _rename(split.first, path);
        _rename(split.second, path);
    }
  }

  void _changed() {
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    for (final tab in _tabs.values.expand((tabs) => tabs)) {
      unawaited(_release(tab).catchError((Object _) {}));
    }
    super.dispose();
  }
}
