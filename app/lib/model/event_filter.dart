import 'protocol.dart';

/// Keeps raw events whose type is in [types].
Stream<JsonObject> eventsOf(Stream<JsonObject> raw, Set<String> types) =>
    raw.where((event) => types.contains(event['type']));
