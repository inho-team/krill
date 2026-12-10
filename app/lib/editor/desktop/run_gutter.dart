import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../theme/tokens.dart';
import '../intel/intel_bridge.dart';
import '../run/run_targets_model.dart';
import 'gutter.dart';

GutterColumn runGutterColumn(
  RunTargetsModel model,
  ValueChanged<RunTarget> onRun,
) => GutterColumn(
  id: 'run',
  width: 16,
  build: (context, line) => ListenableBuilder(
    listenable: model,
    builder: (context, _) {
      final options = model.byLine[line];
      if (options == null || options.isEmpty) return const SizedBox.shrink();
      final l10n = AppLocalizations.of(context);
      if (options.length > 1) {
        return PopupMenuButton<RunTarget>(
          color: KrillColors.surfacePopover,
          tooltip: l10n.editor_run_targets,
          iconSize: 14,
          padding: EdgeInsets.zero,
          icon: const Icon(Icons.play_arrow),
          onSelected: onRun,
          itemBuilder: (_) => [
            for (final target in options)
              PopupMenuItem(
                value: target,
                enabled: target.command.isNotEmpty,
                child: Text(_label(l10n, target)),
              ),
          ],
        );
      }
      final target = options.single;
      final runnable = target.command.isNotEmpty;
      return Tooltip(
        message: _label(l10n, target),
        child: Semantics(
          enabled: runnable,
          button: true,
          label: _label(l10n, target),
          child: GestureDetector(
            behavior: HitTestBehavior.opaque,
            onTap: runnable ? () => onRun(target) : null,
            child: Icon(
              Icons.play_arrow,
              size: 14,
              color: runnable ? KrillColors.textPrimary : KrillColors.textDim,
            ),
          ),
        ),
      );
    },
  ),
);

String _label(AppLocalizations l10n, RunTarget target) => target.command.isEmpty
    ? l10n.editor_run_missing
    : target.kind == 'test'
    ? l10n.editor_run_test(target.name)
    : l10n.editor_run_main(target.name);
