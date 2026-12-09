import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../theme/tokens.dart';

class ChatMessage extends StatelessWidget {
  const ChatMessage({super.key, required this.item});

  final JsonObject item;

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    if (item['type'] != 'message') {
      final summary = item['summary'] as String? ?? '';
      final name = item['name'] as String?;
      return ExpansionTile(
        dense: true,
        tilePadding: EdgeInsets.zero,
        title: Text(
          [?name, summary].join(': '),
          style: KrillType.mobileMeta,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
        ),
        children: [
          Align(
            alignment: Alignment.centerLeft,
            child: SelectableText(summary, style: KrillType.mobileMeta),
          ),
        ],
      );
    }
    final user = item['role'] == 'user';
    final body = Semantics(
      label: user ? copy.m2_user_a11y : copy.m2_agent_a11y,
      child: SelectableText(
        item['text'] as String,
        style: KrillType.mobileBody,
      ),
    );
    if (!user) return body;
    return Align(
      alignment: Alignment.centerRight,
      child: FractionallySizedBox(
        widthFactor: .88,
        child: Align(
          alignment: Alignment.centerRight,
          child: DecoratedBox(
            decoration: BoxDecoration(
              color: KrillColors.surfaceRaised,
              borderRadius: BorderRadius.circular(KrillRadius.mobileSurface),
            ),
            child: Padding(padding: const EdgeInsets.all(12), child: body),
          ),
        ),
      ),
    );
  }
}
