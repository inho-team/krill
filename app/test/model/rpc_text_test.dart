import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/l10n/app_localizations_en.dart';
import 'package:krill_app/l10n/app_localizations_ko.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/model/rpc_text.dart';

void main() {
  test('maps_code_prefix_to_text', () {
    final ko = AppLocalizationsKo();
    final en = AppLocalizationsEn();
    const busy = RpcFailure(-32003, 'git_busy');
    const forbidden = RpcFailure(-32003, ' bot_memory_forbidden : detail');
    const unknown = RpcFailure(
      -32003,
      'decision_forbidden',
      data: {'detail': 'Approval is not allowed.'},
    );

    expect(rpcCode(forbidden), 'bot_memory_forbidden');
    expect(rpcCode(StateError('offline')), isNull);
    expect(rpcText(ko, busy), '다른 git 작업이 끝난 뒤 다시 해 주세요');
    expect(
      rpcText(en, forbidden),
      "This connection can't approve. Open it in the Krill app or on a paired device.",
    );
    expect(rpcText(ko, unknown), 'Approval is not allowed.');
    expect(rpcText(ko, const RpcFailure(-32003, 'unknown')), 'unknown');
  });
}
