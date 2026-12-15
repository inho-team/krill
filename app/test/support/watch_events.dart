import 'dart:convert';

import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/doc.dart';
import 'package:krill_app/src/rust/api/watch/event.dart';

/// Builds the typed `doc` event Rust would decode from [json].
WatchEvent docEvent(JsonObject json) => WatchEvent.doc(
  path: json['path'] as String,
  kind: DocEventKindView.values.byName(json['kind'] as String),
  version: json['version'] as int,
  dirty: json['dirty'] as bool?,
  changes: switch (json['changes']) {
    final List changes => [
      for (final change in changes.cast<JsonObject>())
        TextChangeView(
          range: switch (change['range']) {
            final JsonObject range => TextRangeView(
              start: _pos(range['start'] as JsonObject),
              end: _pos(range['end'] as JsonObject),
            ),
            _ => null,
          },
          text: change['text'] as String,
        ),
    ],
    _ => null,
  },
  holder: switch (json['holder']) {
    final JsonObject holder => HolderView(
      conn: holder['conn'] as String,
      device: holder['device'] as String,
    ),
    _ => null,
  },
  diskHash: json['disk_hash'] as String?,
  newPath: json['new_path'] as String?,
);

/// Builds the typed `lsp` event Rust would decode from [json].
WatchEvent lspEvent(JsonObject json) => WatchEvent.lsp(
  method: json['method'] as String,
  token: json['token'] == null ? null : jsonEncode(json['token']),
  paramsJson: jsonEncode(json['params']),
);

TextPosView _pos(JsonObject json) =>
    TextPosView(line: json['line'] as int, character: json['character'] as int);
