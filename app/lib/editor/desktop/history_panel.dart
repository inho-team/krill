import 'package:material_ui/material_ui.dart';

import '../../l10n/app_localizations.dart';
import '../../theme/tokens.dart';
import '../document.dart';
import '../protocol.dart';

class HistoryPanel extends StatefulWidget {
  const HistoryPanel({super.key, required this.doc});
  final EditorDocument doc;

  @override
  State<HistoryPanel> createState() => _HistoryPanelState();
}

class _HistoryPanelState extends State<HistoryPanel> {
  late final Future<List<FileCommit>> _commits = _load();

  Future<List<FileCommit>> _load() async {
    final response = await widget.doc.rpc.call('git.log_file', {
      'path': widget.doc.path,
      'limit': 100,
    });
    return (response['commits'] as List)
        .cast<Map<String, dynamic>>()
        .map(FileCommit.fromJson)
        .toList();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(l10n.history_title),
      backgroundColor: KrillColors.surfacePopover,
      content: SizedBox(
        width: KrillSizes.palette,
        height: KrillSizes.panelMin,
        child: FutureBuilder(
          future: _commits,
          builder: (context, snapshot) {
            if (snapshot.hasError) {
              return Row(
                children: [
                  const Icon(
                    Icons.error_outline,
                    color: KrillColors.feedbackError,
                  ),
                  Text(l10n.d1_operation_failed),
                ],
              );
            }
            final commits = snapshot.data;
            if (commits == null) {
              return const Center(child: CircularProgressIndicator());
            }
            if (commits.isEmpty) {
              return Center(child: Text(l10n.editor_empty_history));
            }
            return ListView.builder(
              itemCount: commits.length,
              itemExtent: KrillSizes.rowList,
              itemBuilder: (context, index) {
                final item = commits[index];
                return InkWell(
                  onTap: () => Navigator.pop(context, item),
                  child: Row(
                    spacing: KrillSpace.rowGap,
                    children: [
                      Text(
                        item.commit.substring(
                          0,
                          item.commit.length.clamp(0, 7),
                        ),
                        style: KrillType.uiMeta,
                      ),
                      Expanded(
                        child: Text(
                          item.subject,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                      Text(item.author, style: KrillType.uiMeta),
                    ],
                  ),
                );
              },
            );
          },
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.common_close),
        ),
      ],
    );
  }
}
