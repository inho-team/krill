import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../model/protocol.dart';

Future<void> showEditorRecovery(BuildContext context, JsonRpc call) async {
  final copy = AppLocalizations.of(context);
  try {
    final response = await call('doc.recovery.list', const {});
    if (!context.mounted) return;
    final drafts = (response['drafts'] as List)
        .whereType<JsonObject>()
        .toList();
    final selected = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: Text(copy.editor_recovery_title),
        content: SizedBox(
          width: 600,
          height: drafts.isEmpty ? null : 360,
          child: drafts.isEmpty
              ? Text(copy.editor_recovery_empty)
              : ListView.builder(
                  itemCount: drafts.length,
                  itemBuilder: (context, index) {
                    final draft = drafts[index];
                    final path = draft['path'] as String;
                    return ListTile(
                      title: Tooltip(
                        message: path,
                        child: Text(
                          path,
                          maxLines: 2,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      trailing: TextButton(
                        onPressed: () =>
                            Navigator.pop(context, draft['id'] as String),
                        child: Text(copy.editor_recovery_copy),
                      ),
                    );
                  },
                ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: Text(copy.common_close),
          ),
        ],
      ),
    );
    if (!context.mounted || selected == null) return;
    final draft = await call('doc.recovery.read', {'id': selected});
    final text = utf8.decode(base64Decode(draft['text_base64'] as String));
    if (!context.mounted) return;
    await Clipboard.setData(ClipboardData(text: text));
    if (context.mounted) {
      ScaffoldMessenger.maybeOf(context)
          ?.showSnackBar(SnackBar(content: Text(copy.editor_recovery_copied)));
    }
  } catch (_) {
    if (context.mounted) {
      ScaffoldMessenger.maybeOf(context)
          ?.showSnackBar(SnackBar(content: Text(copy.editor_recovery_failed)));
    }
  }
}
