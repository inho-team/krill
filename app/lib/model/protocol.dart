import 'dart:convert';

import '../src/rust/api/session.dart' show Session;
import '../src/rust/api/watch.dart';

typedef JsonObject = Map<String, dynamic>;
typedef JsonRpc = Future<JsonObject> Function(String method, JsonObject params);

/// Runs a typed bridge call on the live session of one machine.
typedef SessionRpc = Future<T> Function<T>(
  Future<T> Function(Session session) body,
);

class RpcFailure implements Exception {
  const RpcFailure(this.code, this.message, {this.data});

  final int code;
  final String message;
  final Object? data;

  static final _wireFormat = RegExp(
    r'^rpc:(-?\d+):(.*?)(?:\ndata:([^\n]*))?$',
    dotAll: true,
  );

  static RpcFailure? parse(String error) {
    final match = _wireFormat.firstMatch(error);
    if (match == null) return null;
    Object? data;
    if (match[3] case final raw?) {
      try {
        data = jsonDecode(raw);
      } on FormatException {
        // Older bridges and invalid metadata still carry a usable failure.
      }
    }
    return RpcFailure(int.parse(match[1]!), match[2]!, data: data);
  }

  @override
  String toString() =>
      'rpc:$code:$message${data == null ? '' : '\ndata:${jsonEncode(data)}'}';
}

enum AgentStatus { blocked, done, working, idle }

enum TermState { starting, running, exited, unreachable }

enum SizeMode { desktop, phoneDriving, phoneSized }

class TermSize {
  const TermSize({this.mode = SizeMode.desktop, this.restoreAt});

  factory TermSize.fromJson(JsonObject json) {
    final time = json['restore_at_ms'] as int?;
    return TermSize(
      mode: switch (json['mode']) {
        'phone_driving' => SizeMode.phoneDriving,
        'phone_sized' => SizeMode.phoneSized,
        _ => SizeMode.desktop,
      },
      restoreAt: time == null
          ? null
          : DateTime.fromMillisecondsSinceEpoch(time, isUtc: true),
    );
  }

  final SizeMode mode;
  final DateTime? restoreAt;
}

class PromptOption {
  const PromptOption({required this.index, required this.label});

  factory PromptOption.fromJson(JsonObject json) =>
      PromptOption(index: json['index'] as int, label: json['label'] as String);

  final int index;
  final String label;
}

class Prompt {
  const Prompt({
    required this.kind,
    required this.title,
    required this.body,
    required this.options,
    required this.fingerprint,
  });

  factory Prompt.fromJson(JsonObject json) => Prompt(
    kind: json['kind'] as String,
    title: json['title'] as String,
    body: List.unmodifiable((json['body'] as List<dynamic>).cast<String>()),
    options: _objects(json['options'], PromptOption.fromJson),
    fingerprint: json['fingerprint'] as String,
  );

  final String kind;
  final String title;
  final List<String> body;
  final List<PromptOption> options;
  final String fingerprint;
}

class TermInfo {
  const TermInfo({
    required this.id,
    this.label,
    this.agent,
    this.cwd,
    this.state = TermState.running,
    this.status,
    this.statusSeq = 0,
    this.cols = 80,
    this.rows = 24,
    this.size = const TermSize(),
    this.exitCode,
    this.exitSignal,
    this.prompt,
    this.statusChangedAt,
  });

  factory TermInfo.fromJson(JsonObject json) {
    final prompt = json['prompt'] as JsonObject?;
    return TermInfo(
      id: json['id'] as int,
      label: json['label'] as String?,
      agent:
          json['agent'] as String? ??
          (json['session'] as JsonObject?)?['agent'] as String?,
      cwd: json['cwd'] as String?,
      state:
          _enumByName(TermState.values, json['state']) ?? TermState.unreachable,
      status: _enumByName(AgentStatus.values, json['status']),
      statusSeq: json['status_seq'] as int? ?? 0,
      cols: json['cols'] as int? ?? 80,
      rows: json['rows'] as int? ?? 24,
      size: TermSize.fromJson(json['size'] as JsonObject? ?? const {}),
      exitCode: json['exit_code'] as int?,
      exitSignal: json['exit_signal'] as int?,
      prompt: prompt == null ? null : Prompt.fromJson(prompt),
    );
  }

  /// Converts a Rust watch terminal with the same rules as [TermInfo.fromJson].
  factory TermInfo.fromWatch(WatchTerm term) {
    final prompt = term.prompt;
    final changed = term.statusChangedAtMs;
    return TermInfo(
      id: term.id,
      label: term.label,
      agent: term.agent,
      cwd: term.cwd,
      state: _enumByName(TermState.values, term.state) ?? TermState.unreachable,
      status: _enumByName(AgentStatus.values, term.status),
      statusSeq: term.statusSeq.toInt(),
      cols: term.cols,
      rows: term.rows,
      size: TermSize.fromJson({
        'mode': term.sizeMode,
        'restore_at_ms': term.restoreAtMs,
      }),
      exitCode: term.exitCode,
      exitSignal: term.exitSignal,
      prompt: prompt == null
          ? null
          : Prompt(
              kind: prompt.kind,
              title: prompt.title,
              body: List.unmodifiable(prompt.body),
              options: List.unmodifiable(
                prompt.options.map(
                  (option) =>
                      PromptOption(index: option.index, label: option.label),
                ),
              ),
              fingerprint: prompt.fingerprint,
            ),
      statusChangedAt: changed == null
          ? null
          : DateTime.fromMillisecondsSinceEpoch(changed),
    );
  }

  final int id;
  final String? label;
  final String? agent;
  final String? cwd;
  final TermState state;
  final AgentStatus? status;
  final int statusSeq;
  final int cols;
  final int rows;
  final TermSize size;
  final int? exitCode;
  final int? exitSignal;
  final Prompt? prompt;
  final DateTime? statusChangedAt;

  TermInfo withStatus(AgentStatus? status, int seq, DateTime? time) => TermInfo(
    id: id,
    label: label,
    agent: agent,
    cwd: cwd,
    state: state,
    status: status,
    statusSeq: seq,
    cols: cols,
    rows: rows,
    size: size,
    exitCode: exitCode,
    exitSignal: exitSignal,
    prompt: prompt,
    statusChangedAt: time,
  );
}

enum EventKind {
  snapshot,
  missed,
  created,
  status,
  size,
  exited,
  agent,
  layout,
  doc,
  other,
}

class Event {
  const Event({
    required this.kind,
    this.id,
    this.rev,
    this.status,
    this.seq,
    this.terms = const [],
    this.raw = const {},
  });

  factory Event.fromJson(JsonObject json) => Event(
    kind: _enumByName(EventKind.values, json['type']) ?? EventKind.other,
    id: json['id'] is int ? json['id'] as int : null,
    rev: json['rev'] as int?,
    status: _enumByName(AgentStatus.values, json['status']),
    seq: json['seq'] as int?,
    terms: _objects(json['terms'], TermInfo.fromJson),
    raw: Map.unmodifiable(json),
  );

  final EventKind kind;
  final int? id;
  final int? rev;
  final AgentStatus? status;
  final int? seq;
  final List<TermInfo> terms;
  final JsonObject raw;
}

class Layout {
  const Layout({this.rev = 0, this.spaces = const []});

  factory Layout.fromJson(JsonObject json) => Layout(
    rev: json['rev'] as int,
    spaces: _objects(json['spaces'], Space.fromJson),
  );

  final int rev;
  final List<Space> spaces;

  JsonObject toJson() => {
    'rev': rev,
    'spaces': spaces.map((space) => space.toJson()).toList(),
  };

  Layout withSpaces(Iterable<Space> value) =>
      Layout(rev: rev, spaces: List.unmodifiable(value));
}

class Space {
  const Space({
    required this.id,
    required this.name,
    required this.path,
    this.worktree,
    this.tabs = const [],
  });

  factory Space.fromJson(JsonObject json) => Space(
    id: json['id'] as String,
    name: json['name'] as String,
    path: json['path'] as String,
    worktree: json['worktree'] as int?,
    tabs: _objects(json['tabs'], LayoutTab.fromJson),
  );

  final String id;
  final String name;
  final String path;
  final int? worktree;
  final List<LayoutTab> tabs;

  Space withTabs(Iterable<LayoutTab> value) => Space(
    id: id,
    name: name,
    path: path,
    worktree: worktree,
    tabs: List.unmodifiable(value),
  );

  JsonObject toJson() => {
    'id': id,
    'name': name,
    'path': path,
    'worktree': worktree,
    'tabs': tabs.map((tab) => tab.toJson()).toList(),
  };
}

class LayoutTab {
  const LayoutTab({required this.id, this.title, required this.root});

  factory LayoutTab.fromJson(JsonObject json) => LayoutTab(
    id: json['id'] as String,
    title: json['title'] as String?,
    root: Node.fromJson(json['root'] as JsonObject),
  );

  final String id;
  final String? title;
  final Node root;

  LayoutTab withRoot(Node node) => LayoutTab(id: id, title: title, root: node);

  JsonObject toJson() => {'id': id, 'title': title, 'root': root.toJson()};
}

enum SplitDir { row, column }

sealed class Node {
  const Node();

  factory Node.fromJson(JsonObject json) => switch (json['type']) {
    'pane' => PaneNode(json['term'] as int?),
    'split' => SplitNode(
      dir: SplitDir.values.byName(json['dir'] as String),
      ratio: (json['ratio'] as num).toDouble(),
      a: Node.fromJson(json['a'] as JsonObject),
      b: Node.fromJson(json['b'] as JsonObject),
    ),
    _ => throw const FormatException('Unknown layout node'),
  };

  PaneNode? paneAt(List<int> path) {
    Node? node = this;
    for (final branch in path) {
      node = switch ((node, branch)) {
        (SplitNode(:final a), 0) => a,
        (SplitNode(:final b), 1) => b,
        _ => null,
      };
    }
    return node is PaneNode ? node : null;
  }

  List<int>? panePath(int term) => switch (this) {
    PaneNode(term: final id) => id == term ? const [] : null,
    SplitNode(:final a, :final b) => switch ((
      a.panePath(term),
      b.panePath(term),
    )) {
      (final List<int> left, null) => [0, ...left],
      (null, final List<int> right) => [1, ...right],
      _ => null,
    },
  };

  Iterable<PaneNode> get panes;
  int get depth;
  JsonObject toJson();
}

class PaneNode extends Node {
  const PaneNode(this.term);

  final int? term;

  @override
  Iterable<PaneNode> get panes => [this];

  @override
  int get depth => 1;

  @override
  JsonObject toJson() => {'type': 'pane', 'term': term};
}

class SplitNode extends Node {
  const SplitNode({
    required this.dir,
    this.ratio = .5,
    required this.a,
    required this.b,
  });

  final SplitDir dir;
  final double ratio;
  final Node a;
  final Node b;

  @override
  Iterable<PaneNode> get panes sync* {
    yield* a.panes;
    yield* b.panes;
  }

  @override
  int get depth {
    final left = a.depth;
    final right = b.depth;
    return 1 + (left > right ? left : right);
  }

  @override
  JsonObject toJson() => {
    'type': 'split',
    'dir': dir.name,
    'ratio': ratio,
    'a': a.toJson(),
    'b': b.toJson(),
  };
}

List<T> _objects<T>(Object? raw, T Function(JsonObject) decode) =>
    List.unmodifiable(
      (raw as List<dynamic>? ?? const []).cast<JsonObject>().map(decode),
    );

T? _enumByName<T extends Enum>(List<T> values, Object? name) =>
    values.where((value) => value.name == name).firstOrNull;
