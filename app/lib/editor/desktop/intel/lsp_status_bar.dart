import 'dart:async';

import 'package:flutter/services.dart' show Clipboard, ClipboardData;
import 'package:material_ui/material_ui.dart';

import '../../../desktop/palette.dart';
import '../../../l10n/app_localizations.dart';
import '../../../theme/tokens.dart';
import '../../diagnostics.dart';
import '../../intel/intel_document.dart';
import '../../intel/symbols.dart' show editorPathWithin;
import '../../lsp/capabilities.dart';
import '../../lsp/lsp_client.dart';
import '../../lsp/lsp_status_model.dart';

String localizedServerState(AppLocalizations l10n, LspServerState state) =>
    switch (state) {
      LspServerState.starting => l10n.editor_server_starting,
      LspServerState.running => l10n.editor_server_running,
      LspServerState.restarting => l10n.editor_server_restarting,
      LspServerState.failed => l10n.editor_server_failed,
      LspServerState.stopping => l10n.editor_server_stopping,
    };

LspServerStatus? serverForDocument(
  List<LspServerStatus> servers,
  String? lang,
  String path,
) {
  if (lang == null) return null;
  final candidates =
      servers
          .where(
            (server) =>
                server.lang == serverLanguage(lang) &&
                editorPathWithin(path, server.root),
          )
          .toList()
        ..sort((a, b) => b.root.length.compareTo(a.root.length));
  return candidates.firstOrNull;
}

class LspStatusBar extends StatelessWidget {
  const LspStatusBar({
    super.key,
    required this.status,
    required this.diagnostics,
    required this.doc,
    required this.cursor,
    required this.onProblems,
    required this.inlayEnabled,
    required this.onToggleInlays,
  });

  final LspStatusModel status;
  final EditorDiagnostics diagnostics;
  final IntelDocument doc;
  final Listenable cursor;
  final VoidCallback? onProblems;
  final bool inlayEnabled;
  final VoidCallback onToggleInlays;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return ListenableBuilder(
      listenable: Listenable.merge([status, diagnostics, cursor]),
      builder: (context, child) {
        final counts = diagnostics.countsFor(doc.path);
        final at = doc.caret;
        final server = serverForDocument(status.servers, doc.lang, doc.path);
        final progress = server == null
            ? null
            : status.progress['${server.lang}|${server.root}'];
        return Container(
          height: 24,
          padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
          decoration: const BoxDecoration(
            color: KrillColors.surfaceChrome,
            border: Border(top: BorderSide(color: KrillColors.borderDefault)),
          ),
          child: LayoutBuilder(
            builder: (context, constraints) => Row(
              spacing: KrillSpace.rowGap,
              children: [
                Tooltip(
                  message: l10n.editor_problems,
                  child: InkWell(
                    onTap: onProblems,
                    child: SizedBox(
                      height: 24,
                      child: Row(
                        spacing: 4,
                        children: [
                          const Icon(
                            Icons.error_outline,
                            size: 14,
                            color: KrillColors.feedbackError,
                          ),
                          Text('${counts.errors}', style: KrillType.uiMeta),
                          const Icon(
                            Icons.warning_amber,
                            size: 14,
                            color: KrillColors.feedbackWarning,
                          ),
                          Text('${counts.warnings}', style: KrillType.uiMeta),
                        ],
                      ),
                    ),
                  ),
                ),
                Text(
                  '${at.line + 1}:${at.character + 1}',
                  style: KrillType.uiMeta,
                ),
                Flexible(
                  child: Tooltip(
                    message: server?.state == LspServerState.failed
                        ? l10n.editor_server_failed_hint
                        : l10n.editor_server_list,
                    child: InkWell(
                      onTap: () => unawaited(_showServers(context)),
                      child: Text(
                        server == null
                            ? l10n.editor_server_off
                            : _summary(l10n, server),
                        style: KrillType.uiMeta,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                  ),
                ),
                if (server != null)
                  _smallButton(
                    Icons.stop_circle_outlined,
                    l10n.editor_server_stop,
                    () => unawaited(_stop(server)),
                  ),
                if (progress != null && constraints.maxWidth >= 520)
                  Flexible(
                    child: Text(
                      progress,
                      style: KrillType.uiMeta,
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                _smallButton(
                  inlayEnabled
                      ? Icons.visibility_outlined
                      : Icons.visibility_off_outlined,
                  l10n.editor_server_inlays,
                  onToggleInlays,
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  static Widget _smallButton(IconData icon, String label, VoidCallback onTap) =>
      Tooltip(
        message: label,
        child: InkWell(
          onTap: onTap,
          child: SizedBox.square(dimension: 24, child: Icon(icon, size: 14)),
        ),
      );

  static String _summary(AppLocalizations l10n, LspServerStatus server) =>
      '${server.server} · ${(server.footprintBytes / 1000000).round()} MB · ${localizedServerState(l10n, server.state)}';

  Future<void> _stop(LspServerStatus server) async {
    try {
      await status.stop(server);
    } catch (_) {
      status.refresh();
    }
  }

  Future<void> _showServers(BuildContext context) async {
    status.refresh();
    final l10n = AppLocalizations.of(context);
    await showDesktopPopup<void>(
      context,
      (context) => Material(
        color: KrillColors.surfacePopover,
        child: ListenableBuilder(
          listenable: status,
          builder: (context, child) => SizedBox(
            width: KrillSizes.palette,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                ListTile(
                  title: Text(l10n.editor_server_list),
                  trailing: IconButton(
                    tooltip: l10n.common_close,
                    onPressed: () => Navigator.pop(context),
                    icon: const Icon(Icons.close),
                  ),
                ),
                if (status.servers.isEmpty)
                  Padding(
                    padding: const EdgeInsets.all(KrillSpace.rowX),
                    child: Text(l10n.editor_server_off),
                  ),
                for (final server in status.servers)
                  ListTile(
                    title: Text(_summary(l10n, server)),
                    subtitle: Text(
                      '${server.lang} · ${server.root}',
                      overflow: TextOverflow.ellipsis,
                    ),
                    trailing: IconButton(
                      tooltip: l10n.editor_server_stop,
                      icon: const Icon(Icons.stop_circle_outlined),
                      onPressed: () => unawaited(_stop(server)),
                    ),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class LspInstallBanner extends StatelessWidget {
  const LspInstallBanner({
    super.key,
    required this.status,
    required this.lang,
    required this.dismissed,
    required this.onDismiss,
  });
  final LspStatusModel status;
  final String lang;
  final Set<String> dismissed;
  final VoidCallback onDismiss;

  static const names = {
    'rust': 'Rust',
    'typescript': 'TypeScript',
    'javascript': 'JavaScript',
    'dart': 'Dart',
    'java': 'Java',
    'kotlin': 'Kotlin',
    'csharp': 'C#',
    'c': 'C',
    'python': 'Python',
    'go': 'Go',
  };

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final serverLang = serverLanguage(lang);
    return ListenableBuilder(
      listenable: status,
      builder: (context, child) {
        if (dismissed.contains(lang) ||
            !status.notInstalled.containsKey(serverLang)) {
          return const SizedBox.shrink();
        }
        final command = status.notInstalled[serverLang];
        return ColoredBox(
          color: KrillColors.surfaceRaised,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
            child: Row(
              spacing: KrillSpace.rowGap,
              children: [
                const Icon(
                  Icons.warning_amber,
                  color: KrillColors.feedbackWarning,
                ),
                Expanded(
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(l10n.editor_server_missing(names[lang] ?? lang)),
                      if (command != null)
                        SelectableText(command, style: KrillType.editor),
                    ],
                  ),
                ),
                if (command != null)
                  TextButton(
                    onPressed: () => unawaited(
                      Clipboard.setData(ClipboardData(text: command)),
                    ),
                    child: Text(l10n.editor_server_copy),
                  ),
                IconButton(
                  tooltip: l10n.common_close,
                  onPressed: onDismiss,
                  icon: const Icon(Icons.close),
                ),
              ],
            ),
          ),
        );
      },
    );
  }
}
