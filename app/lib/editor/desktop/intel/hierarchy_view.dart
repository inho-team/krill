import 'package:material_ui/material_ui.dart';

import '../../../l10n/app_localizations.dart';
import '../../../theme/tokens.dart';
import '../../intel/hierarchy.dart';
import '../../intel/intel_bridge.dart' as fx;

class HierarchyView extends StatelessWidget {
  const HierarchyView({super.key, required this.model, required this.onOpen});
  final HierarchyModel model;
  final ValueChanged<fx.HierarchyItem> onOpen;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return ListenableBuilder(
      listenable: model,
      builder: (context, child) {
        final direction = switch (model.direction) {
          HierarchyDirection.incoming => l10n.editor_hierarchy_incoming,
          HierarchyDirection.outgoing => l10n.editor_hierarchy_outgoing,
          HierarchyDirection.supertypes => l10n.editor_hierarchy_super,
          HierarchyDirection.subtypes => l10n.editor_hierarchy_sub,
        };
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            TextButton.icon(
              onPressed: model.loading ? null : model.flip,
              icon: const Icon(Icons.swap_horiz),
              label: Text(direction),
            ),
            Expanded(
              child: model.loading
                  ? Center(child: Text(l10n.editor_hierarchy_loading))
                  : model.roots.isEmpty
                  ? Center(child: Text(l10n.editor_hierarchy_empty))
                  : ListView(
                      children: [
                        for (final node in model.roots) _node(node, l10n),
                      ],
                    ),
            ),
          ],
        );
      },
    );
  }

  Widget _node(HierarchyNode node, AppLocalizations l10n) {
    final label = node.recursive
        ? '${node.item.name} ${l10n.editor_hierarchy_recursive}'
        : node.item.name;
    if (node.recursive) {
      return InkWell(
        onTap: () => onOpen(node.item),
        child: Padding(
          padding: const EdgeInsets.all(KrillSpace.rowX),
          child: Text(label),
        ),
      );
    }
    return ExpansionTile(
      key: ObjectKey(node),
      visualDensity: VisualDensity.compact,
      minTileHeight: KrillSizes.rowList,
      expansionAnimationStyle: AnimationStyle.noAnimation,
      title: InkWell(
        onTap: () => onOpen(node.item),
        child: Text(label, overflow: TextOverflow.ellipsis),
      ),
      onExpansionChanged: (expanded) {
        if (expanded) model.expand(node);
      },
      children: [
        if (node.loading) Text(l10n.editor_hierarchy_loading),
        for (final child in node.children ?? const <HierarchyNode>[])
          Padding(
            padding: const EdgeInsetsDirectional.only(start: KrillSpace.rowX),
            child: _node(child, l10n),
          ),
      ],
    );
  }
}
