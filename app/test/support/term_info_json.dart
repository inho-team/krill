import 'package:krill_app/model/protocol.dart';

/// Reads a terminal from `watch` JSON the way the app did before the Rust
/// watch types, so tests can check [TermInfo.fromWatch] keeps those rules.
TermInfo termInfoFromJson(JsonObject json) {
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
    prompt: prompt == null ? null : _prompt(prompt),
  );
}

Prompt _prompt(JsonObject json) => Prompt(
  kind: json['kind'] as String,
  title: json['title'] as String,
  body: List.unmodifiable((json['body'] as List<dynamic>).cast<String>()),
  options: List.unmodifiable(
    (json['options'] as List<dynamic>? ?? const []).cast<JsonObject>().map(
      (option) => PromptOption(
        index: option['index'] as int,
        label: option['label'] as String,
      ),
    ),
  ),
  fingerprint: json['fingerprint'] as String,
);

T? _enumByName<T extends Enum>(List<T> values, Object? name) =>
    values.where((value) => value.name == name).firstOrNull;
