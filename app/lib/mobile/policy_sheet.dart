import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../theme/tokens.dart';
import 'first_connection.dart';

const phonePolicyOptions = <int?>[null, 1, 5, 30];

String policyCaption(AppLocalizations copy, int? minutes) => switch (minutes) {
  null => copy.policy_keep,
  1 => copy.policy_after_1,
  5 => copy.policy_after_5,
  30 => copy.policy_after_30,
  _ => copy.policy_after_other(minutes),
};

int? sizePolicyMinutes(JsonObject response) =>
    (response['effective'] as JsonObject)['restore_after_minutes'] as int?;

JsonObject sizePolicyPayload(int? minutes, {int? id}) => {
  'policy': {'restore_after_minutes': minutes},
  'id': ?id,
};

class PolicySheet extends StatefulWidget {
  const PolicySheet({
    super.key,
    required this.selected,
    required this.onChange,
    required this.onDefault,
  });

  final int? selected;
  final Future<void> Function(int?) onChange;
  final VoidCallback onDefault;

  @override
  State<PolicySheet> createState() => _PolicySheetState();
}

class _PolicySheetState extends State<PolicySheet> {
  bool _busy = false;
  bool _failed = false;

  Future<void> _select(int? minutes) async {
    setState(() {
      _busy = true;
      _failed = false;
    });
    try {
      await widget.onChange(minutes);
    } on Exception {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    return SafeArea(
      child: ListView(
        shrinkWrap: true,
        padding: const EdgeInsets.all(KrillSpace.mobileEdge),
        children: [
          MobileTitle(copy.m3_policy_title),
          Text(copy.m3_policy_scope_session, style: KrillType.mobileMeta),
          for (final value in phonePolicyOptions)
            PolicyOption(
              minutes: value,
              selected: value == widget.selected,
              onTap: _busy ? null : () => _select(value),
            ),
          if (_failed) Text(copy.common_send_failed),
          TextButton(
            onPressed: _busy ? null : widget.onDefault,
            child: Text(copy.m3_policy_change_default),
          ),
        ],
      ),
    );
  }
}

class PolicyOption extends StatelessWidget {
  const PolicyOption({
    super.key,
    required this.minutes,
    required this.selected,
    this.detail,
    this.onTap,
  });

  final int? minutes;
  final bool selected;
  final String? detail;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    return Semantics(
      checked: selected,
      inMutuallyExclusiveGroup: true,
      child: ListTile(
        enabled: onTap != null,
        leading: Icon(
          selected ? Icons.radio_button_checked : Icons.radio_button_unchecked,
          color: selected ? KrillColors.accentBase : null,
        ),
        title: Text(policyCaption(copy, minutes), style: KrillType.mobileBody),
        subtitle: detail == null
            ? null
            : Text(detail!, style: KrillType.mobileMeta),
        onTap: onTap,
      ),
    );
  }
}
