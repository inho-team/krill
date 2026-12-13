import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/machine_state.dart';
import '../mobile/hosts_settings.dart';
import '../theme/tokens.dart';
import '../widgets/icon_button.dart';
import '../wiki/wiki_browser.dart';
import '../wiki/wiki_model.dart';
import 'inbox_detail.dart';
import 'inbox_list.dart';
import '../src/rust/api/inbox/views.dart';
import 'inbox_model.dart';
import 'wiki_batch_review.dart';

enum InboxTab { inbox, wiki }

class InboxView extends StatefulWidget {
  const InboxView({
    super.key,
    required this.machine,
    required this.onClose,
    this.initial = InboxTab.inbox,
    this.openItem,
    this.openBatch,
    this.appDir,
    this.wikiMachineId,
    this.onReviewOnMachine,
    this.onPairCurator,
  });

  final MachineState machine;
  final VoidCallback onClose;
  final InboxTab initial;
  final int? openItem;
  final int? openBatch;
  final String? appDir;
  final String? wikiMachineId;
  final void Function(String, int)? onReviewOnMachine;
  final VoidCallback? onPairCurator;

  @override
  State<InboxView> createState() => _InboxViewState();
}

class _InboxViewState extends State<InboxView> {
  late InboxTab _tab;
  late InboxModel _inbox;
  WikiModel? _wiki;
  int? _pendingItem;
  InboxItemView? _item;
  int? _batch;

  @override
  void initState() {
    super.initState();
    _bind();
  }

  @override
  void didUpdateWidget(InboxView oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.machine != widget.machine) {
      _disposeModels();
      _bind();
    } else if (oldWidget.initial != widget.initial ||
        oldWidget.openItem != widget.openItem) {
      _setDestination();
    }
  }

  void _bind() {
    final machine = widget.machine;
    _inbox = InboxModel(machine.rpc, machine.events)
      ..addListener(_selectPendingItem);
    _setDestination();
    unawaited(_inbox.reload());
  }

  void _setDestination() {
    _tab = widget.initial;
    _pendingItem = widget.openItem;
    _item = null;
    _batch = widget.openBatch;
    if (_tab == InboxTab.wiki) _openWiki();
    _selectPendingItem();
  }

  void _openWiki() {
    final machine = widget.machine;
    final directory = widget.appDir;
    _wiki ??= WikiModel(
      machine.rpc,
      machine.events,
      loadShare: directory == null
          ? null
          : () => loadWikiShare(machine.call, directory),
    );
  }

  void _openHosts() {
    final machineId = widget.wikiMachineId;
    if (machineId == null) return;
    final machine = widget.machine;
    unawaited(
      Navigator.of(context).push<void>(
        MaterialPageRoute(
          builder: (_) => HostsSettings(
            call: machine.call,
            events: machine.events,
            machineId: machineId,
          ),
        ),
      ),
    );
  }

  void _selectPendingItem() {
    final id = _pendingItem;
    if (id == null) return;
    final match = _inbox.items.where((item) => item.id == id).firstOrNull;
    if (match == null) return;
    setState(() {
      _pendingItem = null;
      _item = match;
    });
  }

  void _openBatch(int batch) => setState(() {
    _tab = InboxTab.inbox;
    _pendingItem = null;
    _item = _inbox.items
        .where((item) => item.kind == 'wiki_batch' && item.wikiBatch == batch)
        .firstOrNull;
    _batch = _item == null ? batch : null;
  });

  void _openItem(InboxItemView item) => setState(() {
    _pendingItem = null;
    _item = item;
    _batch = null;
  });

  void _back() => setState(() {
    _pendingItem = null;
    _item = null;
    _batch = null;
  });

  void _disposeModels() {
    _inbox.dispose();
    _wiki?.dispose();
    _wiki = null;
  }

  @override
  void dispose() {
    _disposeModels();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    return Material(
      color: KrillColors.surfaceSheet,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: KrillSpace.rowX),
            child: Row(
              children: [
                ListenableBuilder(
                  listenable: widget.machine,
                  builder: (context, _) => SegmentedButton<InboxTab>(
                    style: SegmentedButton.styleFrom(
                      minimumSize: const Size(0, KrillSizes.control),
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    ),
                    showSelectedIcon: false,
                    segments: [
                      ButtonSegment(
                        value: InboxTab.inbox,
                        label: Text(
                          copy.inbox_count(
                            widget.machine.inboxBadge?.open ?? 0,
                          ),
                        ),
                      ),
                      ButtonSegment(
                        value: InboxTab.wiki,
                        label: Text(copy.inbox_wiki_tab),
                      ),
                    ],
                    selected: {_tab},
                    onSelectionChanged: (selection) => setState(() {
                      _tab = selection.single;
                      if (_tab == InboxTab.wiki) _openWiki();
                    }),
                  ),
                ),
                const Spacer(),
                KrillIconButton(
                  icon: Icons.close,
                  label: copy.inbox_close,
                  onPressed: widget.onClose,
                ),
              ],
            ),
          ),
          Expanded(
            child: _tab == InboxTab.wiki
                ? WikiBrowser(
                    model: _wiki!,
                    onReviewBatch: _openBatch,
                    onReviewOnMachine: widget.onReviewOnMachine,
                    onPairCurator: widget.onPairCurator,
                    onHosts: widget.wikiMachineId == null ? null : _openHosts,
                  )
                : LayoutBuilder(
                    builder: (context, constraints) {
                      const listWidth = 320.0;
                      const detailMinWidth = 360.0;
                      final wide =
                          constraints.maxWidth >= listWidth + detailMinWidth;
                      final detail = _buildDetail();
                      final list = InboxList(model: _inbox, onOpen: _openItem);
                      if (!wide && detail == null) return list;
                      return Row(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          if (wide)
                            SizedBox(
                              width: listWidth,
                              child: DecoratedBox(
                                decoration: const BoxDecoration(
                                  border: BorderDirectional(
                                    end: BorderSide(
                                      color: KrillColors.borderDefault,
                                      width: KrillSizes.border,
                                    ),
                                  ),
                                ),
                                child: list,
                              ),
                            ),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                if (!wide)
                                  Align(
                                    alignment: AlignmentDirectional.centerStart,
                                    child: KrillIconButton(
                                      icon: Icons.arrow_back,
                                      label: copy.common_back,
                                      onPressed: _back,
                                    ),
                                  ),
                                Expanded(
                                  child: detail ?? const SizedBox.shrink(),
                                ),
                              ],
                            ),
                          ),
                        ],
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }

  Widget? _buildDetail() {
    final machine = widget.machine;
    if (_item case final item?) {
      return InboxDetail(
        key: ValueKey(item.id),
        item: item,
        rpc: machine.rpc,
        events: machine.events,
      );
    }
    if (_batch case final batch?) {
      return WikiBatchReview(
        key: ValueKey(batch),
        batch: batch,
        verifyCurator: batch == widget.openBatch
            ? () => ensureLocalCurator(machine.call)
            : null,
        rpc: machine.rpc,
        events: machine.events,
      );
    }
    return null;
  }
}
