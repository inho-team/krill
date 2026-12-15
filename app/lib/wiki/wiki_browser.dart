import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/rpc_text.dart';
import '../src/rust/api/wiki/views.dart';
import '../src/rust/api/wiki_share.dart';
import '../theme/tokens.dart';
import 'wiki_add_sheet.dart';
import 'wiki_model.dart';

class WikiBrowser extends StatefulWidget {
  const WikiBrowser({
    super.key,
    required this.model,
    required this.onReviewBatch,
    this.phone = false,
    this.onReviewOnMachine,
    this.onPairCurator,
    this.onHosts,
  });

  final WikiModel model;
  final ValueChanged<int> onReviewBatch;
  final bool phone;
  final void Function(String machine, int batch)? onReviewOnMachine;
  final VoidCallback? onPairCurator;
  final VoidCallback? onHosts;

  @override
  State<WikiBrowser> createState() => _WikiBrowserState();
}

class _WikiBrowserState extends State<WikiBrowser> {
  late final _search = TextEditingController(text: widget.model.query);
  (String, String, WikiBranch?, bool)? _page;
  Future<String?>? _content;

  double get _target =>
      widget.phone ? KrillSizes.touchMin : KrillSizes.pointerMin;

  @override
  void didUpdateWidget(WikiBrowser oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.model != widget.model) {
      _search.text = widget.model.query;
      _page = null;
      _content = null;
    }
  }

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  void _openPage(String path, String title, {WikiHitView? hit}) {
    setState(() {
      _page = (path, title, hit?.branch, hit != null);
      _content = widget.model.show(
        path,
        branch: hit?.branch,
        fromSearch: hit != null,
      );
    });
  }

  void _closePage() {
    setState(() {
      _page = null;
      _content = null;
    });
  }

  @override
  Widget build(BuildContext context) {
    final page = _page;
    return PopScope(
      canPop: page == null,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && _page != null) _closePage();
      },
      child: Stack(
        fit: StackFit.expand,
        children: [
          Offstage(
            offstage: page != null,
            child: ExcludeFocus(
              excluding: page != null,
              child: ListenableBuilder(
                listenable: widget.model,
                builder: _list,
              ),
            ),
          ),
          if (page != null) _detail(context, page),
        ],
      ),
    );
  }

  Widget _list(BuildContext context, Widget? child) {
    final copy = AppLocalizations.of(context);
    final model = widget.model;

    final error = model.error;
    final searching = model.query.isNotEmpty;
    final count = searching ? model.hits.length : model.pages.length;
    return Padding(
      padding: EdgeInsets.all(
        widget.phone ? KrillSpace.mobileEdge : KrillSpace.rowX,
      ),
      child: CustomScrollView(
        primary: false,
        slivers: [
          SliverToBoxAdapter(child: _wikiHeader(copy, model)),
          SliverToBoxAdapter(
            child: Row(
              children: [
                Expanded(
                  child: TextField(
                    controller: _search,
                    onChanged: model.search,
                    decoration: InputDecoration(
                      labelText: copy.wiki_search,
                      constraints: BoxConstraints(minHeight: _target),
                    ),
                  ),
                ),
                const SizedBox(width: KrillSpace.rowGap),
                FilledButton(
                  style: FilledButton.styleFrom(
                    minimumSize: Size(_target, _target),
                  ),
                  onPressed: () =>
                      unawaited(showWikiAddSheet(context, rpc: model.rpc)),
                  child: Text(copy.wiki_add),
                ),
              ],
            ),
          ),
          if (_reviewBanner(copy, model) case final banner?)
            SliverToBoxAdapter(child: banner),
          if (error != null)
            SliverToBoxAdapter(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Semantics(
                    liveRegion: true,
                    child: Text(rpcText(copy, error), style: KrillType.uiBody),
                  ),
                  TextButton(
                    style: TextButton.styleFrom(
                      minimumSize: Size(_target, _target),
                    ),
                    onPressed: searching
                        ? () => model.search(model.query)
                        : () => unawaited(model.reload()),
                    child: Text(copy.common_retry),
                  ),
                ],
              ),
            ),
          if (count == 0 && error == null)
            SliverFillRemaining(
              hasScrollBody: false,
              child: Center(
                child: Text(
                  model.loading
                      ? copy.wiki_loading
                      : searching
                      ? copy.wiki_no_hits
                      : copy.wiki_no_pages,
                  style: KrillType.uiMeta,
                ),
              ),
            )
          else
            SliverList.builder(
              itemCount: count,
              itemBuilder: (context, index) {
                if (searching) {
                  final hit = model.hits[index];
                  return _row(hit.path, hit.title, hit.snippet, hit: hit);
                }
                final page = model.pages[index];
                return _row(page.path, page.title, page.summary);
              },
            ),
        ],
      ),
    );
  }

  Widget _wikiHeader(AppLocalizations copy, WikiModel model) {
    final share = model.share;
    final branches = share?.branches ?? const <BranchChoice>[];
    final local = branches.where((choice) => choice.local).firstOrNull;
    final remote = branches.where((choice) => !choice.local).toList();
    final name = share?.curatorName;
    final minutes = share?.syncMinutes;
    final selected = model.branch;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        if (name != null)
          Text(
            minutes == null
                ? copy.wiki_curator_no_sync(name)
                : copy.wiki_curator_sync(name, minutes),
            style: KrillType.uiMeta,
          ),
        if (model.shareError case final error?)
          Text(rpcText(copy, error), style: KrillType.uiMeta),
        Wrap(
          crossAxisAlignment: WrapCrossAlignment.center,
          spacing: KrillSpace.rowGap,
          children: [
            _branchButton(copy.wiki_branch_shared, selected == null, () {
              _search.clear();
              model.selectBranch(null);
            }),
            _branchButton(
              copy.wiki_branch_here,
              selected?.local == true,
              local == null
                  ? null
                  : () {
                      _search.clear();
                      model.selectBranch(local);
                    },
            ),
            PopupMenuButton<BranchChoice>(
              enabled: remote.isNotEmpty,
              tooltip: copy.wiki_branch_other,
              initialValue: selected?.local == false ? selected : null,
              onSelected: (choice) {
                _search.clear();
                model.selectBranch(choice);
              },
              itemBuilder: (_) => [
                for (final choice in remote)
                  PopupMenuItem(
                    value: choice,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(choice.name),
                        if (choice.offlineDays case final days?)
                          Text(
                            days == 0
                                ? copy.hosts_offline
                                : copy.hosts_offline_days(days),
                            style: KrillType.uiMeta,
                          ),
                      ],
                    ),
                  ),
              ],
              child: ConstrainedBox(
                constraints: BoxConstraints(minHeight: _target),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Flexible(
                      child: Text(
                        selected?.local == false
                            ? selected!.name
                            : copy.wiki_branch_other,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                    const Icon(Icons.arrow_drop_down),
                  ],
                ),
              ),
            ),
            if (widget.onHosts case final open?)
              TextButton(onPressed: open, child: Text(copy.hosts_title)),
          ],
        ),
      ],
    );
  }

  Widget _branchButton(String label, bool selected, VoidCallback? action) =>
      Semantics(
        selected: selected,
        child: TextButton(
          style: TextButton.styleFrom(
            minimumSize: Size(_target, _target),
            backgroundColor: selected ? KrillColors.surfaceRaised : null,
          ),
          onPressed: action,
          child: Text(label),
        ),
      );

  Widget? _reviewBanner(AppLocalizations copy, WikiModel model) {
    final share = model.share;
    final batch = share?.reviewBatch;
    final (label, action, button) = switch (share?.banner) {
      BannerState_CuratorHere(:final batch) => (
        copy.wiki_pending_banner,
        () => widget.onReviewBatch(batch),
        copy.wiki_review_batch,
      ),
      BannerState_ReviewOnCurator(
        :final curatorName,
        :final asOfHours,
        :final machineId,
      ) =>
        (
          copy.wiki_review_on_curator(curatorName, asOfHours),
          batch == null || machineId == null || widget.onReviewOnMachine == null
              ? null
              : () => widget.onReviewOnMachine!(machineId, batch),
          copy.wiki_review_batch,
        ),
      BannerState_CuratorAsleep(:final curatorName) => (
        copy.wiki_curator_asleep(curatorName),
        null,
        null,
      ),
      BannerState_PairCurator(:final curatorName) => (
        copy.wiki_pair_curator(curatorName),
        widget.onPairCurator,
        copy.wiki_pair_button,
      ),
      _ when model.pendingBatch != null => (
        copy.wiki_pending_banner,
        () => widget.onReviewBatch(model.pendingBatch!),
        copy.wiki_review_batch,
      ),
      _ => (null, null, null),
    };
    if (label == null) return null;
    return Material(
      color: KrillColors.surfaceRaised,
      child: Padding(
        padding: const EdgeInsets.all(KrillSpace.rowX),
        child: Wrap(
          spacing: KrillSpace.rowGap,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: [
            Text(label, style: KrillType.uiBody),
            if (button != null && action != null)
              TextButton(
                style: TextButton.styleFrom(
                  minimumSize: Size(_target, _target),
                ),
                onPressed: action,
                child: Text(button),
              ),
          ],
        ),
      ),
    );
  }

  Widget _row(String path, String title, String excerpt, {WikiHitView? hit}) =>
      InkWell(
        onTap: () => _openPage(path, title, hit: hit),
        child: ConstrainedBox(
          constraints: BoxConstraints(minHeight: _target),
          child: Padding(
            padding: const EdgeInsets.all(KrillSpace.rowX),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(title, style: KrillType.uiBody),
                Text(switch (hit?.branch) {
                  WikiBranch_Host(:final name) => '$name · $path',
                  _ => path,
                }, style: KrillType.uiMeta),
                if (excerpt.isNotEmpty) Text(excerpt, style: KrillType.uiMeta),
              ],
            ),
          ),
        ),
      );

  Widget _detail(
    BuildContext context,
    (String, String, WikiBranch?, bool) page,
  ) {
    final (path, title, branch, fromSearch) = page;
    final copy = AppLocalizations.of(context);
    return Material(
      color: KrillColors.surfaceSheet,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              IconButton(
                constraints: BoxConstraints(
                  minWidth: _target,
                  minHeight: _target,
                ),
                tooltip: copy.common_back,
                onPressed: _closePage,
                icon: const BackButtonIcon(),
              ),
              Expanded(child: Text(title, style: KrillType.uiTitle)),
            ],
          ),
          Expanded(
            child: FutureBuilder<String?>(
              future: _content,
              builder: (context, snapshot) {
                if (snapshot.connectionState != ConnectionState.done) {
                  return Center(child: Text(copy.wiki_loading));
                }
                final error = snapshot.error;
                if (error != null) {
                  return Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(rpcText(copy, error)),
                        TextButton(
                          style: TextButton.styleFrom(
                            minimumSize: Size(_target, _target),
                          ),
                          onPressed: () => setState(() {
                            _content = widget.model.show(
                              path,
                              branch: branch,
                              fromSearch: fromSearch,
                            );
                          }),
                          child: Text(copy.common_retry),
                        ),
                      ],
                    ),
                  );
                }
                return _WikiPageText(
                  // A page the daemon sends without content reads as empty.
                  content: snapshot.data ?? '',
                  target: _target,
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

// Match the daemon's TOML fences without interpreting the page source.
final _frontFence = RegExp(r'^\+\+\+\r?(?:\n|$)', multiLine: true);

class _WikiPageText extends StatelessWidget {
  const _WikiPageText({required this.content, required this.target});

  final String content;
  final double target;

  @override
  Widget build(BuildContext context) {
    final opening = _frontFence.matchAsPrefix(content);
    Match? closing;
    if (opening != null && opening.end < content.length) {
      final fences = _frontFence.allMatches(content, opening.end).iterator;
      if (fences.moveNext()) closing = fences.current;
    }
    final body = closing == null ? content : content.substring(closing.end);
    return ListView(
      primary: false,
      padding: const EdgeInsets.all(KrillSpace.rowX),
      children: [
        if (closing != null)
          ExpansionTile(
            minTileHeight: target,
            title: Text(AppLocalizations.of(context).wiki_front_matter),
            children: [
              Align(
                alignment: Alignment.centerLeft,
                child: SelectableText(
                  content.substring(0, closing.end),
                  style: KrillType.terminal,
                ),
              ),
            ],
          ),
        SelectableText(body, style: KrillType.terminal),
      ],
    );
  }
}
