import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../l10n/app_localizations.dart';
import '../model/rpc_text.dart';
import '../theme/tokens.dart';
import 'wiki_add_sheet.dart';
import 'wiki_model.dart';

class WikiBrowser extends StatefulWidget {
  const WikiBrowser({
    super.key,
    required this.model,
    required this.onReviewBatch,
    this.phone = false,
  });

  final WikiModel model;
  final ValueChanged<int> onReviewBatch;
  final bool phone;

  @override
  State<WikiBrowser> createState() => _WikiBrowserState();
}

class _WikiBrowserState extends State<WikiBrowser> {
  late final _search = TextEditingController(text: widget.model.query);
  (String, String)? _page;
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

  void _openPage(String path, String title) {
    setState(() {
      _page = (path, title);
      _content = widget.model.show(path);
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
          if (page != null) _detail(context, page.$1, page.$2),
        ],
      ),
    );
  }

  Widget _list(BuildContext context, Widget? child) {
    final copy = AppLocalizations.of(context);
    final model = widget.model;
    final batch = model.pendingBatch;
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
          if (batch != null)
            SliverToBoxAdapter(
              child: Material(
                color: KrillColors.surfaceRaised,
                child: Padding(
                  padding: const EdgeInsets.all(KrillSpace.rowX),
                  child: Wrap(
                    spacing: KrillSpace.rowGap,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: [
                      Text(copy.wiki_pending_banner, style: KrillType.uiBody),
                      TextButton(
                        style: TextButton.styleFrom(
                          minimumSize: Size(_target, _target),
                        ),
                        onPressed: () => widget.onReviewBatch(batch),
                        child: Text(copy.wiki_review_batch),
                      ),
                    ],
                  ),
                ),
              ),
            ),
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
                  return _row(hit.path, hit.title, hit.snippet);
                }
                final page = model.pages[index];
                return _row(page.path, page.title, page.summary);
              },
            ),
        ],
      ),
    );
  }

  Widget _row(String path, String title, String excerpt) => InkWell(
    onTap: () => _openPage(path, title),
    child: ConstrainedBox(
      constraints: BoxConstraints(minHeight: _target),
      child: Padding(
        padding: const EdgeInsets.all(KrillSpace.rowX),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(title, style: KrillType.uiBody),
            Text(path, style: KrillType.uiMeta),
            if (excerpt.isNotEmpty) Text(excerpt, style: KrillType.uiMeta),
          ],
        ),
      ),
    ),
  );

  Widget _detail(BuildContext context, String path, String title) {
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
                          onPressed: () => _openPage(path, title),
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
