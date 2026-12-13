import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/doc.dart';

import 'fake_session.dart';

/// Answers typed editor calls from a JSON-shaped script.
///
/// Tests keep one `method -> reply` script. Each typed call is turned into the
/// request Rust serializes, handed to [call], and the reply is read back into
/// the typed view. The Rust unit tests in `doc.rs` pin that shape: a change
/// without a range omits `range`, and a save always carries `base_hash`
/// (null when absent) and `expect_missing`.
FakeSession docSession(
  Future<JsonObject> Function(String method, JsonObject params) call,
) {
  JsonObject keyed(Invocation c, JsonObject extra) => {
    'key': {'request_id': c.namedArguments[#requestId]},
    'path': c.namedArguments[#path],
    ...extra,
  };
  HolderView holder(Object? json) {
    final map = json as JsonObject;
    return HolderView(
      conn: map['conn'] as String,
      device: map['device'] as String,
    );
  }

  JsonObject pos(TextPosView at) => {
    'line': at.line,
    'character': at.character,
  };

  return FakeSession()
    ..reply<DocOpenView>(#docOpen, (c) async {
      final json = await call('doc.open', {'path': c.namedArguments[#path]});
      return DocOpenView(
        path: json['path'] as String? ?? '',
        version: json['version'] as int,
        text: json['text'] as String,
        diskHash: json['disk_hash'] as String?,
        diskChanged: json['disk_changed'] as bool? ?? false,
        dirty: json['dirty'] as bool,
        lease: json['lease'] == null ? null : holder(json['lease']),
        you: holder(json['you']),
        readOnly: json['read_only'] as bool,
      );
    })
    ..reply<void>(#docClose, (c) async {
      await call('doc.close', {'path': c.namedArguments[#path]});
      return null;
    })
    ..reply<DocLeaseView>(#docLease, (c) async {
      final json = await call('doc.lease', keyed(c, {}));
      return DocLeaseView(
        version: json['version'] as int,
        text: json['text'] as String,
        you: holder(json['you']),
      );
    })
    ..reply<DocVersionView>(#docChange, (c) async {
      final changes = c.namedArguments[#changes] as List<TextChangeView>;
      final json = await call(
        'doc.change',
        keyed(c, {
          'version': c.namedArguments[#version],
          'changes': [
            for (final change in changes)
              {
                if (change.range != null)
                  'range': {
                    'start': pos(change.range!.start),
                    'end': pos(change.range!.end),
                  },
                'text': change.text,
              },
          ],
        }),
      );
      return DocVersionView(version: json['version'] as int);
    })
    ..reply<HashView>(#docSave, (c) async {
      final json = await call(
        'doc.save',
        keyed(c, {
          'base_hash': c.namedArguments[#baseHash],
          'expect_missing': c.namedArguments[#expectMissing],
        }),
      );
      return HashView(hash: json['hash'] as String);
    })
    ..reply<DocTextView>(#docRevert, (c) async {
      final json = await call('doc.revert', keyed(c, {}));
      return DocTextView(
        version: json['version'] as int,
        text: json['text'] as String,
      );
    })
    ..reply<FsReadView>(#fsRead, (c) async {
      final json = await call('fs.read', {'path': c.namedArguments[#path]});
      return FsReadView(
        text: json['text'] as String?,
        hash: json['hash'] as String? ?? '',
      );
    })
    ..reply<GitDiffView>(#gitDiff, (c) async {
      final json = await call('git.diff', {
        'path': c.namedArguments[#path],
        'file': c.namedArguments[#file],
        'staged': c.namedArguments[#staged],
      });
      return GitDiffView(
        text: json['text'] as String? ?? '',
        binary: json['binary'] == true,
        truncated: json['truncated'] == true,
      );
    });
}
