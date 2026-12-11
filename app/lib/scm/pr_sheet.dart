import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../theme/tokens.dart';
import 'scm_model.dart';

typedef _PrInput = ({String title, String body, String? base, bool draft});

Future<void> showPrSheet(BuildContext context, ScmModel model) async {
  final branch = model.status?['branch'];
  final input = await showDialog<_PrInput>(
    context: context,
    builder: (context) => const _PrSheet(),
  );
  if (input == null ||
      !context.mounted ||
      !model.allowed.prCreate ||
      branch != model.status?['branch']) {
    return;
  }
  await model.createPr(
    title: input.title,
    body: input.body,
    base: input.base,
    draft: input.draft,
  );
}

class _PrSheet extends StatefulWidget {
  const _PrSheet();

  @override
  State<_PrSheet> createState() => _PrSheetState();
}

class _PrSheetState extends State<_PrSheet> {
  String _title = '';
  String _body = '';
  String _base = '';
  bool _draft = false;

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return AlertDialog(
      title: Text(l10n.scm_create_pr),
      scrollable: true,
      content: SizedBox(
        width: KrillSizes.panelSide,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          spacing: KrillSpace.paneGap,
          children: [
            TextField(
              autofocus: true,
              onChanged: (value) => setState(() => _title = value.trim()),
              decoration: InputDecoration(labelText: l10n.scm_pr_title),
            ),
            TextField(
              minLines: 3,
              maxLines: 6,
              onChanged: (value) => _body = value,
              decoration: InputDecoration(labelText: l10n.scm_pr_body),
            ),
            TextField(
              onChanged: (value) => _base = value.trim(),
              decoration: InputDecoration(labelText: l10n.scm_pr_base),
            ),
            CheckboxListTile(
              title: Text(l10n.scm_pr_draft),
              value: _draft,
              onChanged: (value) => setState(() => _draft = value ?? false),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(l10n.d1_cancel),
        ),
        FilledButton(
          onPressed: _title.isEmpty
              ? null
              : () => Navigator.pop(context, (
                  title: _title,
                  body: _body,
                  base: _base.isEmpty ? null : _base,
                  draft: _draft,
                )),
          child: Text(l10n.scm_create_pr),
        ),
      ],
    );
  }
}
