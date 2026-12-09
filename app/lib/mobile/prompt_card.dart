import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../theme/tokens.dart';

class PromptCard extends StatelessWidget {
  const PromptCard({
    super.key,
    required this.prompt,
    required this.agent,
    required this.commandFocus,
    required this.focusCommand,
    required this.onAnswer,
    required this.onLater,
    required this.onStop,
    required this.onTerminal,
    required this.sending,
  });

  final Prompt prompt;
  final String agent;
  final FocusNode commandFocus;
  final bool focusCommand;
  final ValueChanged<int>? onAnswer;
  final VoidCallback onLater;
  final VoidCallback? onStop;
  final VoidCallback onTerminal;
  final bool sending;

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    final command = prompt.body.join('\n');
    return DecoratedBox(
      decoration: BoxDecoration(
        color: KrillColors.surfacePopover,
        borderRadius: BorderRadius.circular(KrillRadius.mobileSurface),
      ),
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(copy.m2_card_title(agent), style: KrillType.uiTitle),
            Text(prompt.title, style: KrillType.mobileBody),
            const SizedBox(height: 8),
            Focus(
              key: const ValueKey('prompt-command-focus'),
              focusNode: commandFocus,
              autofocus: focusCommand,
              child: Semantics(
                label: copy.m2_card_command_a11y(command),
                excludeSemantics: true,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: KrillColors.surfaceSheet,
                    borderRadius: BorderRadius.circular(KrillRadius.row),
                  ),
                  child: Padding(
                    padding: const EdgeInsets.all(10),
                    child: Text(
                      command,
                      style: KrillType.mobileTerminal.copyWith(height: 1.4),
                    ),
                  ),
                ),
              ),
            ),
            if (sending)
              Semantics(
                liveRegion: true,
                child: Text(copy.m2_card_loading, style: KrillType.mobileMeta),
              ),
            for (final option in prompt.options) ...[
              if (prompt.options.length > 1 && option == prompt.options.last)
                const Divider(),
              OutlinedButton(
                style: OutlinedButton.styleFrom(
                  minimumSize: const Size(0, KrillSizes.touchMin),
                  alignment: Alignment.centerLeft,
                ),
                onPressed: onAnswer == null
                    ? null
                    : () => onAnswer!(option.index),
                child: Text(option.label),
              ),
            ],
            Wrap(
              children: [
                if (prompt.options.isNotEmpty) ...[
                  TextButton(
                    onPressed: onLater,
                    child: Text(copy.m2_card_later),
                  ),
                  TextButton(onPressed: onStop, child: Text(copy.m2_card_stop)),
                ],
                TextButton(
                  onPressed: onTerminal,
                  child: Text(copy.m2_card_terminal),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}
