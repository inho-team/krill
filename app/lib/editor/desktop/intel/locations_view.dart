import 'package:material_ui/material_ui.dart';

import '../../../l10n/app_localizations.dart';
import '../../../theme/tokens.dart';
import '../../intel/intel_bridge.dart' as fx;
import '../../intel/intel_document.dart';
import '../../intel/navigation.dart';
import '../../protocol.dart';
import '../open_editor.dart';

class DesktopNavigator implements EditorNavigator {
  const DesktopNavigator(this.context);
  final BuildContext context;

  @override
  Future<void> open(String path, {Pos? at}) async {
    if (!context.mounted) return;
    final scope = EditorTabsScope.maybeOf(context);
    final space = scope?.spaceId;
    final tabs = scope?.tabs;
    if (tabs == null || space == null) return;
    final canonical = tabs.registry.canonicalPath(path);
    final alreadyOpen = tabs
        .tabsOf(space)
        .any(
          (tab) => tab.kind.path == canonical && tab.doc?.isAttached == true,
        );
    if (!alreadyOpen) {
      await tabs.registry.rpc.call('fs.read', {'path': path});
    }
    if (!context.mounted) return;
    await openEditor(context, path, line: at?.line, character: at?.character);
  }
}

String navigationMessage(AppLocalizations l10n, NavigationMessage message) =>
    switch (message) {
      NavigationMessage.noResults => l10n.editor_location_empty,
      NavigationMessage.outsideProject => l10n.editor_location_forbidden,
      NavigationMessage.failed => l10n.d1_operation_failed,
    };

class LocationsView extends StatelessWidget {
  const LocationsView({super.key, required this.model, required this.onOpen});
  final LocationsModel model;
  final ValueChanged<fx.Location> onOpen;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return ListenableBuilder(
      listenable: model,
      builder: (context, child) {
        if (model.count == 0) {
          return Center(child: Text(l10n.editor_location_empty));
        }
        return ListView(
          children: [
            Padding(
              padding: const EdgeInsets.all(KrillSpace.rowX),
              child: Text(l10n.editor_location_count(model.name, model.count)),
            ),
            for (final MapEntry(key: path, value: items)
                in model.byFile.entries)
              ExpansionTile(
                key: PageStorageKey(path),
                expansionAnimationStyle: AnimationStyle.noAnimation,
                initiallyExpanded: model.byFile.keys.first == path,
                title: Tooltip(
                  message: path,
                  child: Text(
                    '$path · ${items.length}',
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
                onExpansionChanged: (opened) {
                  if (opened) model.load(path);
                },
                children: [
                  for (final item in items)
                    InkWell(
                      onTap: () => onOpen(item),
                      child: Padding(
                        padding: const EdgeInsets.all(KrillSpace.rowX),
                        child: Row(
                          spacing: KrillSpace.rowGap,
                          children: [
                            Text(
                              '${item.range.start.line + 1}',
                              style: KrillType.uiMeta,
                            ),
                            Expanded(child: _preview(path, item)),
                          ],
                        ),
                      ),
                    ),
                ],
              ),
          ],
        );
      },
    );
  }

  Widget _preview(String path, fx.Location item) {
    final row = item.range.start.line;
    final text = model.preview(path, row) ?? '';
    final start = utf16Column(text, item.range.start.character);
    final end = item.range.end.line == row
        ? utf16Column(text, item.range.end.character).clamp(start, text.length)
        : text.length;
    return Text.rich(
      TextSpan(
        children: [
          TextSpan(text: text.substring(0, start)),
          TextSpan(
            text: text.substring(start, end),
            style: const TextStyle(color: KrillColors.accentBase),
          ),
          TextSpan(text: text.substring(end)),
        ],
      ),
      maxLines: 1,
      overflow: TextOverflow.ellipsis,
    );
  }
}
