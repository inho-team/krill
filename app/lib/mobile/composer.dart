import 'dart:convert';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../theme/tokens.dart';
import 'chat_journal.dart';

class Composer extends StatelessWidget {
  const Composer({
    super.key,
    required this.controller,
    required this.onSend,
    required this.queued,
    this.error,
    this.enabled = true,
  });

  final TextEditingController controller;
  final VoidCallback? onSend;
  final bool queued, enabled;
  final String? error;

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    return Padding(
      padding: const EdgeInsets.fromLTRB(
        KrillSpace.mobileEdge,
        6,
        KrillSpace.mobileEdge,
        8,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.end,
            children: [
              Expanded(
                child: TextField(
                  controller: controller,
                  enabled: enabled,
                  inputFormatters: [_chatLimit],
                  minLines: 1,
                  maxLines: 4,
                  style: KrillType.mobileBody,
                  decoration: InputDecoration(
                    hintText: copy.m2_composer_placeholder,
                  ),
                ),
              ),
              const SizedBox(width: 6),
              ValueListenableBuilder<TextEditingValue>(
                valueListenable: controller,
                builder: (context, value, _) => IconButton.filled(
                  tooltip: copy.m2_composer_send,
                  onPressed: value.text.trim().isEmpty ? null : onSend,
                  icon: const Icon(Icons.arrow_upward),
                ),
              ),
            ],
          ),
          if (queued)
            Semantics(
              liveRegion: true,
              child: Text(
                copy.m2_composer_queued_note,
                style: KrillType.mobileMeta,
              ),
            ),
          if (error case final text?)
            Semantics(
              liveRegion: true,
              child: Text(
                text,
                style: KrillType.mobileMeta.copyWith(
                  color: KrillColors.feedbackError,
                ),
              ),
            ),
        ],
      ),
    );
  }
}

final _chatLimit = TextInputFormatter.withFunction(
  (previous, next) =>
      next.text.length <= chatTextLimit &&
          utf8.encode(next.text).length <= chatTextLimit
      ? next
      : previous,
);
