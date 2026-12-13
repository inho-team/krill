import '../model/protocol.dart';
import '../src/rust/api/doc.dart' show HolderView, TextChangeView;
import '../src/rust/api/watch/event.dart';

class Pos {
  const Pos(this.line, this.character);
  factory Pos.fromJson(JsonObject json) =>
      Pos(json['line'] as int, json['character'] as int);

  final int line, character;
  JsonObject toJson() => {'line': line, 'character': character};
}

class DocRange {
  const DocRange(this.start, this.end);
  factory DocRange.fromJson(JsonObject json) => DocRange(
    Pos.fromJson(json['start'] as JsonObject),
    Pos.fromJson(json['end'] as JsonObject),
  );

  final Pos start, end;
  JsonObject toJson() => {'start': start.toJson(), 'end': end.toJson()};
}

class Change {
  const Change({this.range, required this.text});
  factory Change.fromJson(JsonObject json) => Change(
    range: json['range'] == null
        ? null
        : DocRange.fromJson(json['range'] as JsonObject),
    text: json['text'] as String,
  );

  final DocRange? range;
  final String text;
  JsonObject toJson() => {'range': range?.toJson(), 'text': text};
}

class EditKey {
  const EditKey(this.requestId);
  factory EditKey.fromJson(JsonObject json) =>
      EditKey(json['request_id'] as String);

  final String requestId;
  JsonObject toJson() => {'request_id': requestId};
}

enum DocEventKind { changed, lease, disk, saved, renamed }

class DocEvent {
  const DocEvent({
    required this.path,
    required this.kind,
    required this.version,
    this.changes,
    this.dirty,
    this.holder,
    this.diskHash,
    this.newPath,
  });

  /// Reads a document event that Rust decoded.
  factory DocEvent.fromView(WatchEvent_Doc event) => DocEvent(
    path: event.path,
    kind: switch (event.kind) {
      DocEventKindView.changed => DocEventKind.changed,
      DocEventKindView.lease => DocEventKind.lease,
      DocEventKindView.disk => DocEventKind.disk,
      DocEventKindView.saved => DocEventKind.saved,
      DocEventKindView.renamed => DocEventKind.renamed,
    },
    version: event.version,
    dirty: event.dirty,
    changes: event.changes?.map(_change).toList(),
    holder: event.holder,
    diskHash: event.diskHash,
    newPath: event.newPath,
  );

  final String path;
  final DocEventKind kind;
  final int version;
  final List<Change>? changes;
  final bool? dirty;
  final HolderView? holder;
  final String? diskHash, newPath;

  JsonObject toJson() => {
    'type': 'doc',
    'path': path,
    'kind': kind.name,
    'version': version,
    'dirty': ?dirty,
    'changes': changes?.map((change) => change.toJson()).toList(),
    'holder': holder == null
        ? null
        : {'conn': holder!.conn, 'device': holder!.device},
    'disk_hash': diskHash,
    'new_path': newPath,
  };
}

Change _change(TextChangeView change) => Change(
  range: switch (change.range) {
    final range? => DocRange(
      Pos(range.start.line, range.start.character),
      Pos(range.end.line, range.end.character),
    ),
    null => null,
  },
  text: change.text,
);

extension DocEventStream on Stream<WatchEvent> {
  /// The document events among typed daemon events.
  Stream<DocEvent> get docEvents =>
      where((event) => event is WatchEvent_Doc)
          .cast<WatchEvent_Doc>()
          .map(DocEvent.fromView);
}

class BlameLine {
  factory BlameLine.fromJson(JsonObject json) => BlameLine(
    line: json['line'] as int,
    commit: json['commit'] as String,
    author: json['author'] as String,
    time: DateTime.parse(json['time'] as String),
    summary: json['summary'] as String,
  );

  JsonObject toJson() => {
    'line': line,
    'commit': commit,
    'author': author,
    'time': time.toIso8601String(),
    'summary': summary,
  };

  bool get uncommitted => commit == List.filled(40, '0').join();

  const BlameLine({
    required this.line,
    required this.commit,
    required this.author,
    required this.time,
    required this.summary,
  });
  final int line;
  final String commit, author, summary;
  final DateTime time;
}

abstract final class EditorErrors {
  static const composing = 'composing';
  static const unavailable = 'unavailable';
  static const fsConflict = 'fs_conflict';
  static const fsForbidden = 'fs_forbidden';
  static const fsTooLarge = 'fs_too_large';
  static const fsBinary = 'fs_binary';
  static const docNotOpen = 'doc_not_open';
  static const docNotLeased = 'doc_not_leased';
  static const docVersionMismatch = 'doc_version_mismatch';
  static const editConflict = 'edit_conflict';
  static const invalidRange = 'invalid_range';
  static const searchTooMany = 'search_too_many';
  static const lspUnavailable = 'lsp_unavailable';
  static const lspNotInstalled = 'lsp_not_installed';
  static const lspError = 'lsp_error';
  static const lspCancelled = 'lsp_cancelled';
  static const notFound = 'not_found';
  static const requestConflict = 'request_conflict';

  static String code(Object error) => error is RpcFailure
      ? error.message.split(RegExp(r'[:\s]')).first
      : 'unexpected_error';
}

class FileCommit {
  const FileCommit({
    required this.commit,
    required this.author,
    required this.time,
    required this.subject,
  });

  factory FileCommit.fromJson(Map<String, dynamic> json) => FileCommit(
    commit: json['commit'] as String,
    author: json['author'] as String,
    time: DateTime.parse(json['time'] as String),
    subject: json['subject'] as String,
  );

  final String commit, author, subject;
  final DateTime time;

  Map<String, dynamic> toJson() => {
    'commit': commit,
    'author': author,
    'time': time.toIso8601String(),
    'subject': subject,
  };
}
