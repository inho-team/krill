import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/model/protocol.dart';

void main() {
  test('parse_without_data_is_unchanged', () {
    const encoded = 'rpc:-32602:invalid_params';
    final failure = RpcFailure.parse(encoded)!;
    expect(failure.code, -32602);
    expect(failure.message, 'invalid_params');
    expect(failure.data, isNull);
    expect(failure.toString(), encoded);
  });

  test('parse_reads_data_json', () {
    const encoded =
        'rpc:-32003:lsp_not_installed\n'
        'data:{"install":"rustup component add rust-analyzer"}';
    final failure = RpcFailure.parse(encoded)!;
    expect(failure.message, 'lsp_not_installed');
    expect(failure.data, {'install': 'rustup component add rust-analyzer'});
    expect(failure.toString(), encoded);
  });

  test('multiline_message_without_data_keeps_message', () {
    expect(RpcFailure.parse('rpc:-1:a\nb')!.message, 'a\nb');
  });

  test('bad_data_json_is_null', () {
    final failure = RpcFailure.parse('rpc:-1:a\ndata:unparseable')!;
    expect(failure.message, 'a');
    expect(failure.data, isNull);
  });
}
