import 'dart:async';
import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import 'wiki_add_sheet.dart';

/// Receives the launch share once and subsequent shares from Android.
class ShareIntake {
  ShareIntake(this._onTooLarge) {
    _channel.setMethodCallHandler((call) async {
      if (call.method != 'shared') throw MissingPluginException(call.method);
      final draft = _decode(call.arguments);
      if (draft != null) _drafts.add(draft);
    });
  }

  static const _channel = MethodChannel('dev.krill.app/share');
  final void Function() _onTooLarge;
  final _drafts = StreamController<WikiDraft>();
  bool _initialRequested = false;
  bool _disposed = false;

  Stream<WikiDraft> get drafts => _drafts.stream;

  Future<WikiDraft?> initial() async {
    if (_initialRequested || _disposed) return null;
    _initialRequested = true;
    final data = await _channel.invokeMethod<Object?>('initial');
    return _disposed ? null : _decode(data);
  }

  WikiDraft? _decode(Object? data) {
    if (data is! Map) return null;
    final name = (data['name'] as String?)?.trim() ?? '';
    switch (data['kind']) {
      case 'too_large':
        _onTooLarge();
        return null;
      case 'file':
        final bytes = data['bytes'];
        if (bytes is! Uint8List) return null;
        if (bytes.length > wikiMaxRawBytes) {
          _onTooLarge();
          return null;
        }
        return WikiDraft(kind: 'file', name: name, bytes: bytes);
      case 'text':
        final text = data['text'];
        if (text is! String) return null;
        final trimmed = text.trim();
        if (trimmed.isEmpty) return null;
        if (utf8.encode(text).length > wikiMaxRawBytes) {
          _onTooLarge();
          return null;
        }
        if (!trimmed.contains(RegExp(r'[\r\n]')) &&
            (trimmed.startsWith('http://') || trimmed.startsWith('https://'))) {
          return WikiDraft(
            kind: 'url',
            name: name.isEmpty ? trimmed : name,
            url: trimmed,
          );
        }
        return WikiDraft(
          kind: 'text',
          name: name.isEmpty
              ? trimmed
                    .split(RegExp(r'[\r\n]'))
                    .first
                    .characters
                    .take(80)
                    .toString()
              : name,
          text: text,
        );
      default:
        return null;
    }
  }

  void dispose() {
    _disposed = true;
    _channel.setMethodCallHandler(null);
    unawaited(_drafts.close());
  }
}

void showShareLimit(BuildContext context) {
  final copy = AppLocalizations.of(context);
  ScaffoldMessenger.of(context)
      .showSnackBar(SnackBar(content: Text(copy.share_too_large)));
}

Future<void> showSharedWikiDraft(
  BuildContext context,
  WikiDraft draft,
  List<WikiDestination> machines,
) async {
  final copy = AppLocalizations.of(context);
  if (machines.isEmpty) {
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(copy.share_no_machine)));
    return;
  }
  await showWikiAddSheet(
    context,
    call: machines.first.call,
    initial: draft,
    destinations: machines.length > 1 ? machines : const [],
  );
}
