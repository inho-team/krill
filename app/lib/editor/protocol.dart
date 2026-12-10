import '../model/protocol.dart';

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

class Holder {
  const Holder({required this.conn, required this.device});
  factory Holder.fromJson(JsonObject json) =>
      Holder(conn: json['conn'] as String, device: json['device'] as String);

  final String conn, device;
  JsonObject toJson() => {'conn': conn, 'device': device};

  @override
  bool operator ==(Object other) =>
      other is Holder && conn == other.conn && device == other.device;

  @override
  int get hashCode => Object.hash(conn, device);
}

class EditKey {
  const EditKey(this.requestId);
  factory EditKey.fromJson(JsonObject json) =>
      EditKey(json['request_id'] as String);

  final String requestId;
  JsonObject toJson() => {'request_id': requestId};
}

class DocOpenResult {
  const DocOpenResult({
    this.path,
    required this.version,
    required this.text,
    required this.diskHash,
    this.diskChanged,
    required this.dirty,
    required this.lease,
    required this.you,
    required this.readOnly,
  });

  factory DocOpenResult.fromJson(JsonObject json) => DocOpenResult(
    path: json['path'] as String?,
    version: json['version'] as int,
    text: json['text'] as String,
    diskHash: json['disk_hash'] as String?,
    diskChanged: json['disk_changed'] as bool?,
    dirty: json['dirty'] as bool,
    lease: _holder(json['lease']),
    you: Holder.fromJson(json['you'] as JsonObject),
    readOnly: json['read_only'] as bool,
  );

  final String? path;
  final int version;
  final String text;
  final String? diskHash;
  final bool? diskChanged;
  final bool dirty;
  final Holder? lease;
  final Holder you;
  final bool readOnly;

  JsonObject toJson() => {
    'path': ?path,
    'version': version,
    'text': text,
    'disk_hash': diskHash,
    'disk_changed': ?diskChanged,
    'dirty': dirty,
    'lease': lease?.toJson(),
    'you': you.toJson(),
    'read_only': readOnly,
  };
}

class DocLeaseResult {
  const DocLeaseResult({
    required this.version,
    required this.text,
    required this.you,
  });
  factory DocLeaseResult.fromJson(JsonObject json) => DocLeaseResult(
    version: json['version'] as int,
    text: json['text'] as String,
    you: Holder.fromJson(json['you'] as JsonObject),
  );

  final int version;
  final String text;
  final Holder you;

  JsonObject toJson() => {
    'version': version,
    'text': text,
    'you': you.toJson(),
  };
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

  factory DocEvent.fromJson(JsonObject json) => DocEvent(
    path: json['path'] as String,
    kind: DocEventKind.values.byName(json['kind'] as String),
    version: json['version'] as int,
    dirty: json['dirty'] as bool?,
    changes: (json['changes'] as List?)
        ?.cast<JsonObject>()
        .map(Change.fromJson)
        .toList(),
    holder: _holder(json['holder']),
    diskHash: json['disk_hash'] as String?,
    newPath: json['new_path'] as String?,
  );

  final String path;
  final DocEventKind kind;
  final int version;
  final List<Change>? changes;
  final bool? dirty;
  final Holder? holder;
  final String? diskHash, newPath;

  JsonObject toJson() => {
    'type': 'doc',
    'path': path,
    'kind': kind.name,
    'version': version,
    'dirty': ?dirty,
    'changes': changes?.map((change) => change.toJson()).toList(),
    'holder': holder?.toJson(),
    'disk_hash': diskHash,
    'new_path': newPath,
  };
}

Holder? _holder(Object? json) =>
    json == null ? null : Holder.fromJson(json as JsonObject);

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
