import 'dart:async';

import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../mobile/first_connection.dart';
import '../mobile/fleet.dart';
import '../model/machine_state.dart';
import '../model/protocol.dart';
import '../model/rpc_text.dart';
import '../push/push_service.dart';
import '../theme/tokens.dart';
import '../widgets/status_mark.dart';
import '../wiki/wiki_browser.dart';
import '../wiki/wiki_model.dart';
import 'inbox_detail.dart';
import '../src/rust/api/inbox/views.dart';
import 'inbox_model.dart';
import 'wiki_batch_review.dart';

enum _Section { inbox, wiki }

class InboxScreen extends StatefulWidget {
  const InboxScreen({super.key, required this.fleet, this.open});

  final Fleet fleet;
  final InboxTarget? open;

  @override
  State<InboxScreen> createState() => _InboxScreenState();
}

class _InboxScreenState extends State<InboxScreen> {
  final _inboxes = <String, (MachineState, InboxModel)>{};
  _Section _section = _Section.inbox;
  String? _wikiMachine;
  MachineState? _wikiConnection;
  WikiModel? _wiki;
  InboxTarget? _pending;
  bool _openScheduled = false;

  Fleet get _fleet => widget.fleet;

  @override
  void initState() {
    super.initState();
    _pending = widget.open;
    _fleet.addListener(_fleetChanged);
    _syncMachines();
  }

  @override
  void didUpdateWidget(InboxScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.fleet != _fleet) {
      oldWidget.fleet.removeListener(_fleetChanged);
      _disposeModels();
      _fleet.addListener(_fleetChanged);
    }
    if (oldWidget.open != widget.open) _pending = widget.open;
    _syncMachines();
  }

  @override
  void dispose() {
    _fleet.removeListener(_fleetChanged);
    _disposeModels();
    super.dispose();
  }

  void _disposeModels() {
    for (final (_, model) in _inboxes.values) {
      model.dispose();
    }
    _inboxes.clear();
    _wiki?.dispose();
    _wiki = null;
    _wikiConnection = null;
  }

  void _fleetChanged() => setState(_syncMachines);

  void _syncMachines() {
    final online = <String, MachineState>{
      for (final entry in _fleet.machines.entries)
        if (entry.value.phase == ConnectionPhase.live) entry.key: entry.value,
    };
    _inboxes.removeWhere((id, binding) {
      if (identical(online[id], binding.$1)) return false;
      binding.$2.dispose();
      return true;
    });
    for (final entry in online.entries) {
      _inboxes.putIfAbsent(entry.key, () {
        final machine = entry.value;
        final model = InboxModel(machine.rpc, machine.rawEvents);
        unawaited(model.reload());
        model.addListener(_inboxChanged);
        return (machine, model);
      });
    }
    if (_section == _Section.wiki) _syncWiki();
    _scheduleOpen();
  }

  void _syncWiki() {
    if (_wikiMachine == null || _fleet.store[_wikiMachine!] == null) {
      _wikiMachine =
          _inboxes.keys.firstOrNull ?? _fleet.store.machines.firstOrNull?.id;
    }
    final machine = _inboxes[_wikiMachine]?.$1;
    if (identical(machine, _wikiConnection)) return;
    _wiki?.dispose();
    _wikiConnection = machine;
    _wiki = machine == null ? null : WikiModel(machine.rpc, machine.rawEvents);
  }

  void _inboxChanged() {
    setState(() {});
    _scheduleOpen();
  }

  void _scheduleOpen() {
    if (_pending == null || _openScheduled) return;
    _openScheduled = true;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      _openScheduled = false;
      if (!mounted || _pending == null) return;
      final target = _pending!;
      final model = _inboxes[target.machine]?.$2;
      if (model == null || model.loading) return;
      _pending = null;
      final item = model.items
          .where(
            (item) =>
                item.doneAt == null &&
                (target.decision != null
                    ? item.kind == 'decision' &&
                          item.decisionId == target.decision
                    : item.id == target.item),
          )
          .firstOrNull;
      if (model.error == null && item != null) _openItem(target.machine, item);
    });
  }

  void _openItem(String machine, InboxItemView item) {
    _pending = null;
    _pushDetail(
      machine,
      (state) => InboxDetail(
        item: item,
        rpc: state.rpc,
        raw: state.rawEvents,
        phone: true,
      ),
      settings: RouteSettings(
        arguments: (
          machine: machine,
          kind: item.decisionId == null ? 'inbox' : 'decision',
          id: item.decisionId ?? item.id,
        ),
      ),
    );
  }

  void _pushDetail(
    String machine,
    Widget Function(MachineState) buildDetail, {
    RouteSettings? settings,
  }) {
    Navigator.of(context).push<void>(
      MaterialPageRoute(
        settings: settings,
        builder: (context) {
          final copy = AppLocalizations.of(context);
          return Scaffold(
            appBar: AppBar(title: MobileTitle(copy.inbox_title)),
            body: SafeArea(
              child: ListenableBuilder(
                listenable: _fleet,
                builder: (_, _) {
                  final state = _fleet.machines[machine];
                  if (state == null || state.phase != ConnectionPhase.live) {
                    return Center(child: Text(copy.inbox_offline));
                  }
                  return buildDetail(state);
                },
              ),
            ),
          );
        },
      ),
    );
  }

  void _openBatch(String machine, int batch) {
    final model = _inboxes[machine]?.$2;
    final item = model?.items
        .where((item) => item.kind == 'wiki_batch' && item.wikiBatch == batch)
        .firstOrNull;
    if (item != null) {
      _openItem(machine, item);
    } else {
      _pushDetail(
        machine,
        (state) => WikiBatchReview(
          batch: batch,
          rpc: state.rpc,
          raw: state.rawEvents,
          phone: true,
        ),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    return Scaffold(
      appBar: AppBar(title: MobileTitle(copy.inbox_title)),
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.all(KrillSpace.rowX),
              child: SegmentedButton<_Section>(
                style: SegmentedButton.styleFrom(
                  minimumSize: const Size.square(KrillSizes.touchMin),
                  visualDensity: VisualDensity.standard,
                ),
                showSelectedIcon: false,
                segments: [
                  ButtonSegment(
                    value: _Section.inbox,
                    label: Text(copy.inbox_title),
                  ),
                  ButtonSegment(
                    value: _Section.wiki,
                    label: Text(copy.inbox_wiki_tab),
                  ),
                ],
                selected: {_section},
                onSelectionChanged: (selection) => setState(() {
                  _pending = null;
                  _section = selection.single;
                  if (_section == _Section.wiki) _syncWiki();
                }),
              ),
            ),
            Expanded(
              child: _section == _Section.inbox
                  ? _inboxBody(copy)
                  : _wikiBody(copy),
            ),
          ],
        ),
      ),
    );
  }

  Widget _inboxBody(AppLocalizations copy) {
    final machines = _fleet.store.machines;
    final rows =
        [
          for (final machine in machines)
            for (final item
                in _inboxes[machine.id]?.$2.items ?? const <InboxItemView>[])
              (machine, item),
        ]..sort((a, b) {
          final order = b.$2.createdAt.compareTo(a.$2.createdAt);
          if (order != 0) return order;
          final machine = a.$1.id.compareTo(b.$1.id);
          return machine == 0 ? b.$2.id.compareTo(a.$2.id) : machine;
        });
    final loading = _inboxes.values.any((entry) => entry.$2.loading);
    final failed = _inboxes.values.any((entry) => entry.$2.error != null);
    return ListView(
      children: [
        for (final machine in machines)
          if (_inboxes[machine.id] case (_, final model))
            if (model.error case final error?)
              ListTile(
                title: Text(rpcText(copy, error)),
                subtitle: machines.length > 1
                    ? Text(_fleet.store.nameOf(machine))
                    : null,
                trailing: IconButton(
                  tooltip: copy.common_retry,
                  style: IconButton.styleFrom(
                    minimumSize: const Size.square(KrillSizes.touchMin),
                    visualDensity: VisualDensity.standard,
                  ),
                  onPressed: model.reload,
                  icon: const Icon(Icons.refresh),
                ),
              )
            else
              const SizedBox.shrink()
          else
            ListTile(
              leading: const Icon(
                Icons.warning_amber_rounded,
                color: KrillColors.feedbackWarning,
              ),
              title: Text(
                copy.inbox_machine_offline(_fleet.store.nameOf(machine)),
              ),
            ),
        for (final (machine, item) in rows)
          ListTile(
            key: ValueKey((machine.id, item.id)),
            minTileHeight: KrillSizes.touchMin,
            leading: StatusMark(
              item.needsReview ? AgentStatus.blocked : AgentStatus.idle,
              compact: true,
            ),
            title: Text(item.title, style: KrillType.uiBody),
            subtitle: Text(
              [
                ?item.bot,
                if (machines.length > 1) _fleet.store.nameOf(machine),
                DateFormat.jm(
                  copy.localeName,
                ).format(DateTime.fromMillisecondsSinceEpoch(item.createdAt)),
              ].join(' · '),
              style: KrillType.uiMeta,
            ),
            onTap: () => _openItem(machine.id, item),
          ),
        if (rows.isEmpty &&
            (loading || (!failed && machines.length == _inboxes.length)))
          Padding(
            padding: const EdgeInsets.all(KrillSpace.mobileEdge),
            child: Text(
              loading ? copy.inbox_loading : copy.inbox_empty,
              style: KrillType.uiMeta,
              textAlign: TextAlign.center,
            ),
          ),
      ],
    );
  }

  Widget _wikiBody(AppLocalizations copy) {
    final machines = _fleet.store.machines;
    final wiki = _wiki;
    final selected = _wikiMachine;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (machines.length > 1)
          SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(
              horizontal: KrillSpace.mobileEdge,
            ),
            child: Row(
              children: [
                for (final machine in machines)
                  Padding(
                    padding: const EdgeInsetsDirectional.only(
                      end: KrillSpace.rowGap,
                    ),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(
                        minHeight: KrillSizes.touchMin,
                      ),
                      child: ChoiceChip(
                        visualDensity: VisualDensity.standard,
                        materialTapTargetSize: MaterialTapTargetSize.padded,
                        label: Text(_fleet.store.nameOf(machine)),
                        selected: machine.id == selected,
                        onSelected: (_) => setState(() {
                          _wikiMachine = machine.id;
                          _syncWiki();
                        }),
                      ),
                    ),
                  ),
              ],
            ),
          ),
        Expanded(
          child: wiki == null || selected == null
              ? Center(child: Text(copy.inbox_offline))
              : WikiBrowser(
                  model: wiki,
                  phone: true,
                  onReviewBatch: (batch) => _openBatch(selected, batch),
                ),
        ),
      ],
    );
  }
}
