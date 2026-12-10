import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/comments.dart';
import 'package:krill_app/model/protocol.dart';

void main() {
  test('send_calls_chat_reply_with_formatted_text', () async {
    final drafts = CommentDrafts()
      ..add(const LineComment('src/a.rs', 12, 13, 'Check this'));
    final expected = formatLineComments(drafts.items);
    final result = await sendLineComments(drafts, 7, (method, args) async {
      expect(method, 'chat.reply');
      expect(args, {'id': 7, 'text': expected});
      return {};
    });
    expect(result, CommentSendResult.sent);
    expect(drafts.items, isEmpty);
    drafts.dispose();
  });
  test('format_single_line_and_range', () {
    const single = LineComment('src/a.rs', 12, 12, 'use "x"\nplease');
    expect(
      formatLineComment(single),
      'File: src/a.rs\nLine: 12\nUser comment: "use \\"x\\"\\nplease"',
    );
    expect(
      formatLineComment(const LineComment('src/a.rs', 3, 7, 'check')),
      contains('Lines: 3-7'),
    );
  });

  test('failed_send_keeps_drafts', () async {
    for (final error in [
      const RpcFailure(-32015, 'prompt_pending'),
      const RpcFailure(-32004, 'not_found'),
      null,
    ]) {
      final drafts = CommentDrafts()
        ..add(LineComment('a', 1, 1, error == null ? '한' * 6000 : 'check'));
      var sent = 0;
      final result = await sendLineComments(drafts, 7, (method, args) async {
        sent++;
        throw error!;
      });
      expect(drafts.items, hasLength(1));
      expect(sent, error == null ? 0 : 1);
      expect(
        result,
        error == null
            ? CommentSendResult.tooLong
            : error.code == -32015
            ? CommentSendResult.promptPending
            : CommentSendResult.targetGone,
      );
      drafts.dispose();
    }
  });
}
