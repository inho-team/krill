import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../src/rust/api/machines.dart';
import '../src/rust/api/term_size.dart';
import '../theme/tokens.dart';
import 'first_connection.dart';
import 'fleet.dart';
import 'policy_sheet.dart';
import 'terminal_screen.dart';

class TerminalSettings extends StatefulWidget {
  const TerminalSettings({
    super.key,
    required this.fleet,
    required this.textSize,
    this.onHosts,
  });

  final Fleet fleet;
  final PhoneTextSize textSize;
  final VoidCallback? onHosts;

  @override
  State<TerminalSettings> createState() => _TerminalSettingsState();
}

class _TerminalSettingsState extends State<TerminalSettings> {
  final _policy = <String, int?>{};
  final _live = <String>{};
  final _pending = <String, int?>{};
  final _busy = <String>{};
  final _errors = <String>{};

  Fleet get _fleet => widget.fleet;

  @override
  void initState() {
    super.initState();
    _fleet.addListener(_changed);
    _changed();
  }

  void _changed() {
    final online = _fleet.store.machines
        .where((machine) => _fleet.online(machine.id))
        .map((machine) => machine.id)
        .toSet();
    final newlyOnline = online.difference(_live);
    _live
      ..clear()
      ..addAll(online);
    for (final id in newlyOnline) {
      unawaited(_sync(id));
    }
    if (mounted) setState(() {});
  }

  void _choose(String id, int? value) {
    setState(() {
      _pending[id] = value;
      _errors.remove(id);
    });
    if (_fleet.online(id)) unawaited(_sync(id));
  }

  Future<void> _sync(String id) async {
    final machine = _fleet.machines[id];
    if (machine == null || !_busy.add(id)) return;
    final writing = _pending.containsKey(id);
    final value = _pending[id];
    try {
      if (writing) {
        await machine.rpc(
          (rpc) => rpc.termSizeSetPolicy(
            policy: SizePolicyView(restoreAfterMinutes: value),
          ),
        );
        if (_pending[id] == value) _pending.remove(id);
        _policy[id] = value;
      } else {
        final result = await machine.rpc((rpc) => rpc.termSizePolicy());
        _policy[id] = result.restoreAfterMinutes;
      }
      _errors.remove(id);
    } on Exception {
      if (_fleet.online(id)) _errors.add(id);
    } finally {
      _busy.remove(id);
      if (mounted) {
        setState(() {});
        if (_fleet.online(id) &&
            _pending.containsKey(id) &&
            (!writing || _pending[id] != value)) {
          unawaited(_sync(id));
        }
      }
    }
  }

  @override
  void dispose() {
    _fleet.removeListener(_changed);
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    return Scaffold(
      appBar: AppBar(title: MobileTitle(copy.m4_title)),
      body: SafeArea(
        child: ListView(
          padding: const EdgeInsets.all(KrillSpace.mobileEdge),
          children: [
            if (widget.onHosts case final onHosts?)
              ListTile(
                title: Text(copy.hosts_title),
                trailing: const Icon(Icons.chevron_right),
                onTap: onHosts,
              ),
            if (_fleet.store.machines.isEmpty) ...[
              Text(copy.m4_empty_title, style: KrillType.uiTitle),
              Text(copy.m4_empty_body, style: KrillType.mobileMeta),
            ],
            for (final machine in _fleet.store.machines) _group(machine, copy),
            const SizedBox(height: 18),
            ValueListenableBuilder<double>(
              valueListenable: widget.textSize,
              builder: (_, size, _) => Wrap(
                spacing: 10,
                children: [
                  Text(copy.m4_text_size_title, style: KrillType.uiTitle),
                  Text(
                    copy.m4_text_size_value(size.round()),
                    style: KrillType.mobileTerminal,
                  ),
                  Text(copy.m4_text_size_scope, style: KrillType.mobileMeta),
                ],
              ),
            ),
            const SizedBox(height: 6),
            Text(copy.m4_text_size_hint, style: KrillType.mobileMeta),
          ],
        ),
      ),
    );
  }

  Widget _group(MachineInfo machine, AppLocalizations copy) {
    final id = machine.id;
    final online = _live.contains(id);
    final pending = _pending.containsKey(id);
    final known = pending || _policy.containsKey(id);
    final minutes = pending ? _pending[id] : _policy[id];
    final custom = known && !phonePolicyOptions.contains(minutes);
    return Padding(
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Wrap(
            spacing: 8,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Semantics(
                header: true,
                child: Text(
                  copy.m4_group_title(_fleet.store.nameOf(machine)),
                  style: KrillType.uiTitle,
                ),
              ),
              if (!online)
                Text(
                  copy.m4_offline,
                  style: KrillType.mobileMeta.copyWith(
                    color: KrillColors.feedbackWarning,
                  ),
                ),
            ],
          ),
          const SizedBox(height: 6),
          Text(copy.policy_explain, style: KrillType.mobileMeta),
          for (final value in [...phonePolicyOptions, if (custom) minutes])
            PolicyOption(
              minutes: value,
              selected: known && minutes == value,
              detail: [
                if (known && minutes == value) copy.policy_default_tag,
                value == null
                    ? copy.policy_keep_desc
                    : copy.policy_after_desc(value),
              ].join(' · '),
              onTap: !phonePolicyOptions.contains(value)
                  ? null
                  : () => _choose(id, value),
            ),
          if (!online) Text(copy.m4_offline_note, style: KrillType.mobileMeta),
          if (_errors.contains(id))
            TextButton(
              onPressed: () => _sync(id),
              child: Text(copy.common_retry),
            ),
        ],
      ),
    );
  }
}
