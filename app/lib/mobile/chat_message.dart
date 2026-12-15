import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../src/rust/api/chat.dart';
import '../theme/tokens.dart';

class ChatMessage extends StatelessWidget {
  const ChatMessage({super.key, required this.item});

  final ChatItemView item;

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    return switch (item) {
      ChatItemView_Message(:final role, :final text) => _message(
        copy,
        role == ChatRoleView.user,
        text,
      ),
      ChatItemView_ToolCall(:final name, :final summary) => _tool(
        name,
        summary,
      ),
      ChatItemView_ToolResult(:final name, :final summary) => _tool(
        name,
        summary,
      ),
      // The history list skips these rows.
      ChatItemView_Unknown() => const SizedBox.shrink(),
    };
  }

  Widget _tool(String? name, String summary) => ExpansionTile(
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

  Widget _message(AppLocalizations copy, bool user, String text) {
    final body = Semantics(
      label: user ? copy.m2_user_a11y : copy.m2_agent_a11y,
      child: SelectableText(text, style: KrillType.mobileBody),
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
