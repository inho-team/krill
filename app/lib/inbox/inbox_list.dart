import 'dart:async';

import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../model/rpc_text.dart';
import '../theme/tokens.dart';
import '../widgets/status_mark.dart';
import '../src/rust/api/inbox/views.dart';
import 'inbox_model.dart';

class InboxList extends StatelessWidget {
  const InboxList({
    super.key,
    required this.model,
    required this.onOpen,
    this.machineLabel,
  });

  final InboxModel model;
  final ValueChanged<InboxItemView> onOpen;
  final String Function(InboxItemView)? machineLabel;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return ListenableBuilder(
      listenable: model,
      builder: (context, _) {
        final items = model.items;
        final error = model.error;
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
              child: Text(l10n.inbox_title, style: KrillType.uiTitle),
            ),
            CheckboxListTile(
              title: Text(l10n.inbox_show_done, style: KrillType.uiBody),
              contentPadding: const EdgeInsets.symmetric(
                horizontal: KrillSpace.rowX,
              ),
              materialTapTargetSize: MaterialTapTargetSize.padded,
              value: model.showDone,
              onChanged: (value) {
                model.showDone = value ?? false;
                unawaited(model.reload());
              },
            ),
            if (error != null)
              Padding(
                padding: const EdgeInsets.all(KrillSpace.rowX),
                child: Text(rpcText(l10n, error), style: KrillType.uiBody),
              ),
            Expanded(
              child: items.isEmpty
                  ? Center(
                      child: model.loading
                          ? Text(l10n.inbox_loading, style: KrillType.uiMeta)
                          : error == null
                          ? Text(l10n.inbox_empty, style: KrillType.uiMeta)
                          : null,
                    )
                  : ListView.builder(
                      padding: EdgeInsets.zero,
                      itemCount: items.length,
                      itemBuilder: (context, index) {
                        final item = items[index];
                        final machine = machineLabel?.call(item);
                        final time = DateFormat.jm(l10n.localeName).format(
                          DateTime.fromMillisecondsSinceEpoch(item.createdAt),
                        );
                        return InkWell(
                          key: ValueKey(item.id),
                          onTap: () => onOpen(item),
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(
                              minHeight: KrillSizes.touchMin,
                            ),
                            child: Padding(
                              padding: const EdgeInsets.all(KrillSpace.rowX),
                              child: Row(
                                children: [
                                  StatusMark(
                                    item.needsReview
                                        ? AgentStatus.blocked
                                        : AgentStatus.idle,
                                    compact: true,
                                  ),
                                  const SizedBox(width: KrillSpace.rowGap),
                                  Expanded(
                                    child: Column(
                                      crossAxisAlignment:
                                          CrossAxisAlignment.start,
                                      children: [
                                        Text(
                                          item.title,
                                          style: KrillType.uiBody,
                                        ),
                                        Text(
                                          [
                                            ?item.bot,
                                            if (machine != null &&
                                                machine.isNotEmpty)
                                              machine,
                                            time,
                                          ].join(' · '),
                                          style: KrillType.uiMeta,
                                        ),
                                      ],
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        );
                      },
                    ),
            ),
          ],
        );
      },
    );
  }
}
