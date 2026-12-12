import 'dart:convert';
import 'dart:io';

import '../model/protocol.dart';
import 'fleet.dart' show SessionKey;

const chatTextLimit = 16384;
const chatQueueLimit = 32;
const _journalLimit = (chatQueueLimit + 1) * (6 * chatTextLimit + 256);

enum ChatSendState {
  queued,
  sending,
  unconfirmed,
  rejected,
  queueFull,
  closed,
  writeFailed,
}

class ChatSend {
  const ChatSend(this.id, this.text, [this.state = ChatSendState.queued]);

  factory ChatSend.fromJson(JsonObject json) => ChatSend(
    json['id'] as String,
    json['text'] as String,
    ChatSendState.values.byName(json['state'] as String),
  );

  final String id, text;
  final ChatSendState state;

  ChatSend withState(ChatSendState next) => ChatSend(id, text, next);

  JsonObject toJson() => {'id': id, 'text': text, 'state': state.name};
}

class ChatJournalState {
  ChatJournalState({this.draft = '', List<ChatSend>? sends})
    : sends = sends ?? [];

  factory ChatJournalState.fromJson(JsonObject json) {
    final draft = json['draft'] as String;
    final rows = json['sends'] as List;
    if (utf8.encode(draft).length > chatTextLimit ||
        rows.length > chatQueueLimit) {
      throw const FormatException('Chat journal exceeds its limits');
    }
    final sends = rows.cast<JsonObject>().map(ChatSend.fromJson).toList();
    if (sends.map((send) => send.id).toSet().length != sends.length ||
        sends.any(
          (send) =>
              !RegExp(r'^[0-9a-f]{32}$').hasMatch(send.id) ||
              utf8.encode(send.text).length > chatTextLimit,
        )) {
      throw const FormatException('Invalid chat journal entry');
    }
    return ChatJournalState(draft: draft, sends: sends);
  }

  String draft;
  final List<ChatSend> sends;

  JsonObject toJson() => {
    'draft': draft,
    'sends': sends.map((send) => send.toJson()).toList(),
  };
}

class ChatJournal {
  ChatJournal(String? appDir, SessionKey key)
    : _file = appDir == null
          ? null
          : File(
              '$appDir/chat/${base64Url.encode(utf8.encode(key.$1))}/${key.$2}.json',
            );

  final File? _file;
  ChatJournalState _memory = ChatJournalState();
  static final _writes = <String, Future<void>>{};

  Future<ChatJournalState> read() => _transact(null);

  /// Commits the mutation before a caller can attempt delivery.
  Future<ChatJournalState> change(void Function(ChatJournalState) change) =>
      _transact(change);

  Future<ChatJournalState> _transact(
    void Function(ChatJournalState)? change,
  ) async {
    final file = _file;
    if (file == null) {
      final next = ChatJournalState(
        draft: _memory.draft,
        sends: [..._memory.sends],
      );
      change?.call(next);
      _memory = next;
      return next;
    }
    final previous = _writes[file.path] ?? Future<void>.value();
    final operation = previous.then((_) async {
      final state = await _read(file);
      if (change != null) {
        change(state);
        await _save(file, state);
      }
      return state;
    });
    final settled = operation.then<void>(
      (_) {},
      onError: (Object _, StackTrace _) {},
    );
    _writes[file.path] = settled;
    try {
      return await operation;
    } finally {
      if (identical(_writes[file.path], settled)) _writes.remove(file.path);
    }
  }

  Future<ChatJournalState> _read(File file) async {
    if (!await file.exists()) return ChatJournalState();
    final reader = await file.open();
    try {
      final data = await reader.read(_journalLimit + 1);
      if (data.length > _journalLimit) {
        throw const FormatException('Chat journal file is too large');
      }
      return ChatJournalState.fromJson(
        jsonDecode(utf8.decode(data)) as JsonObject,
      );
    } finally {
      await reader.close();
    }
  }

  Future<void> _save(File file, ChatJournalState state) async {
    await file.parent.create(recursive: true);
    final staged = File('${file.path}.tmp');
    await staged.writeAsString(jsonEncode(state.toJson()), flush: true);
    await staged.rename(file.path);
  }
}
