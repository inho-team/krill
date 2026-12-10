import 'dart:convert';

import 'package:flutter/foundation.dart';

import '../model/protocol.dart';
import 'protocol.dart';

class LineComment {
  const LineComment(this.relPath, this.startLine, this.endLine, this.body);
  final String relPath;
  final int startLine, endLine;
  final String body;
}

String formatLineComment(LineComment comment) {
  final quoted = comment.body
      .replaceAll(r'\', r'\\')
      .replaceAll('"', r'\"')
      .replaceAll('\r', r'\r')
      .replaceAll('\n', r'\n');
  final location = comment.startLine == comment.endLine
      ? 'Line: ${comment.startLine}'
      : 'Lines: ${comment.startLine}-${comment.endLine}';
  return 'File: ${comment.relPath}\n$location\nUser comment: "$quoted"';
}

String formatLineComments(List<LineComment> comments) =>
    comments.map(formatLineComment).join('\n\n');

List<TermInfo> agentTargets(
  Layout layout,
  Map<int, TermInfo> terms,
  String spaceId,
) {
  final space = layout.spaces.where((item) => item.id == spaceId).firstOrNull;
  final seen = <int>{};
  return [
    for (final tab in space?.tabs ?? const <LayoutTab>[])
      for (final pane in tab.root.panes)
        if (terms[pane.term] case final term?)
          if (term.agent != null &&
              term.state != TermState.exited &&
              seen.add(term.id))
            term,
  ];
}

class CommentDrafts extends ChangeNotifier {
  final _items = <LineComment>[];
  bool _disposed = false;
  List<LineComment> get items => List.unmodifiable(_items);

  void add(LineComment item) {
    _items.add(item);
    notifyListeners();
  }

  void remove(LineComment item) {
    if (_items.remove(item)) notifyListeners();
  }

  void removeSent(List<LineComment> sent) {
    if (_disposed) return;
    _items.removeWhere(sent.contains);
    notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    super.dispose();
  }
}

enum CommentSendResult { sent, tooLong, promptPending, targetGone, failed }

Future<CommentSendResult> sendLineComments(
  CommentDrafts drafts,
  int id,
  JsonRpc call,
) async {
  final items = drafts.items;
  if (items.isEmpty) return CommentSendResult.sent;
  final text = formatLineComments(items);
  if (utf8.encode(text).length > 16384) return CommentSendResult.tooLong;
  try {
    await call('chat.reply', {'id': id, 'text': text});
  } catch (error) {
    return switch (EditorErrors.code(error)) {
      'prompt_pending' => CommentSendResult.promptPending,
      'not_found' ||
      'terminal_exited' ||
      'terminated' => CommentSendResult.targetGone,
      _ when error is RpcFailure && error.code == -32015 =>
        CommentSendResult.promptPending,
      _ => CommentSendResult.failed,
    };
  }
  drafts.removeSent(items);
  return CommentSendResult.sent;
}
