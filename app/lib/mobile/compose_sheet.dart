import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../theme/tokens.dart';
import 'first_connection.dart';

class ComposeSheet extends StatefulWidget {
  const ComposeSheet({super.key, required this.onSubmit});

  final ValueChanged<String> onSubmit;

  @override
  State<ComposeSheet> createState() => _ComposeSheetState();
}

class _ComposeSheetState extends State<ComposeSheet> {
  final _text = TextEditingController();

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    return SafeArea(
      child: SingleChildScrollView(
        padding: EdgeInsets.fromLTRB(
          KrillSpace.mobileEdge,
          KrillSpace.mobileEdge,
          KrillSpace.mobileEdge,
          KrillSpace.mobileEdge + MediaQuery.viewInsetsOf(context).bottom,
        ),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            MobileTitle(copy.m3_compose_title),
            const SizedBox(height: 12),
            TextField(
              controller: _text,
              minLines: 4,
              maxLines: 7,
              decoration: InputDecoration(
                hintText: copy.m3_compose_placeholder,
              ),
            ),
            const SizedBox(height: 12),
            ValueListenableBuilder<TextEditingValue>(
              valueListenable: _text,
              builder: (_, value, _) => FilledButton(
                style: FilledButton.styleFrom(minimumSize: const Size(0, 48)),
                onPressed: value.text.isEmpty
                    ? null
                    : () => widget.onSubmit(value.text),
                child: Text(copy.m3_compose_send),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
