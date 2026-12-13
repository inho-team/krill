import 'dart:async';
import 'dart:convert';

import 'package:material_ui/material_ui.dart';

import '../bridge/subscription.dart';
import '../l10n/app_localizations.dart';
import '../model/protocol.dart';
import '../src/rust/api/chat.dart';
import '../src/rust/api/session.dart' show Session;
import '../theme/tokens.dart';
import 'chat_message.dart';

class ChatFeed {
  const ChatFeed(this.lines, this.close);

  final Stream<String> lines;
  final Future<void> Function() close;
}

class ChatHistory extends StatefulWidget {
  const ChatHistory({
    super.key,
    required this.id,
    required this.session,
    required this.online,
    required this.rpc,
    required this.onPreview,
    this.openFeed,
  });

  final int id;
  final Session? session;
  final bool online;
  final SessionRpc rpc;
  final ValueChanged<String> onPreview;
  final Future<ChatFeed> Function(Session?, BigInt?)? openFeed;

  @override
  State<ChatHistory> createState() => _ChatHistoryState();
}

class _ChatHistoryState extends State<ChatHistory> {
  static const _pageRows = 200;
  static const _pageBytes = 1 << 20;
  static const _maxRows = 800;
  static const _maxBytes = 4 << 20;
  static const _center = ValueKey('chat-history-center');

  final _items = <_Row>[];
  late ScrollController _scroll;
  int _bytes = 0;
  // Number of rows on the older side of the viewport's fixed center.
  int _pivot = 0;
  StreamSubscription<String>? _listener;
  ChatFeed? _feed;
  BigInt? _cursor;
  int? _before;
  String? _session;
  int _generation = 0;
  bool _loading = false;
  bool _pageError = false;
  bool _feedError = false;
  bool _legacy = false;
  bool _showingOlder = false;
  bool _detached = false;

  @override
  void initState() {
    super.initState();
    _scroll = ScrollController(keepScrollOffset: false)..addListener(_scrolled);
    _restart();
  }

  @override
  void didUpdateWidget(ChatHistory oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.id != oldWidget.id) {
      _clear();
      _restart();
    } else if (widget.online != oldWidget.online ||
        !identical(widget.session, oldWidget.session)) {
      _restart();
    }
  }

  void _clear() {
    _cursor = null;
    _before = null;
    _session = null;
    _bytes = 0;
    _pivot = 0;
    _items.clear();
    _legacy = false;
    _showingOlder = false;
    _detached = false;
    if (_scroll.hasClients) _moveCenter(0);
  }

  void _restart() {
    final generation = ++_generation;
    final closing = _close();
    _loading = false;
    _pageError = false;
    _feedError = false;
    if (widget.online) unawaited(_connect(generation, closing));
  }

  Future<void> _close() async {
    final listener = _listener;
    final feed = _feed;
    _listener = null;
    _feed = null;
    await listener?.cancel();
    await feed?.close();
  }

  bool _current(int generation) => mounted && _generation == generation;

  Future<void> _connect(int generation, Future<void> closing) async {
    try {
      await Future.wait([closing, if (_cursor == null) _initial(generation)]);
      if (!_current(generation)) return;
      final feed = await (widget.openFeed ?? _nativeFeed)(
        widget.session,
        _cursor,
      );
      if (!_current(generation)) {
        await feed.close();
        return;
      }
      _feed = feed;
      _listener = feed.lines.listen(
        (line) {
          if (_current(generation)) _receive(line);
        },
        onError: (Object _) => _showFeedError(generation),
        onDone: () {
          if (widget.openFeed == null) _showFeedError(generation);
        },
      );
    } catch (_) {
      _showFeedError(generation);
    }
  }

  void _showFeedError(int generation) {
    if (_current(generation)) setState(() => _feedError = true);
  }

  Future<void> _initial(int generation) async {
    _Page page;
    try {
      page = _Page(await widget.rpc((rpc) => rpc.chatHistory(id: widget.id)));
    } on RpcFailure catch (error) {
      if (error.code != -32601) rethrow;
      if (_current(generation)) setState(() => _legacy = true);
      return;
    }
    if (!_current(generation)) return;
    setState(() {
      _items.addAll(page.rows);
      _bytes += page.bytes;
      _pivot = _items.length;
      _before = page.before;
      _cursor = BigInt.from(page.resume);
      _session = page.session;
    });
    if (page.rows.lastOrNull case final row?) _preview(row.item);
  }

  Future<ChatFeed> _nativeFeed(Session? session, BigInt? cursor) async {
    final lines = session == null
        ? const Stream<String>.empty()
        : subscriptionLines(() => session.chat(id: widget.id, cursor: cursor));
    return ChatFeed(lines, () async {});
  }

  void _receive(String line) {
    final event = jsonDecode(line) as JsonObject;
    switch (event['type']) {
      case 'reset':
        final legacy = _legacy;
        setState(() {
          _clear();
          if (legacy) {
            _legacy = true;
          } else {
            _restart();
          }
        });
      case 'entry':
        final row = _Row.fromEvent(event, bytes: utf8.encode(line).length);
        final cursor = BigInt.from(row.cursor);
        if (_cursor != null && cursor < _cursor!) return;
        _cursor = cursor;
        _preview(row.item);
        if (!_detached) setState(() => _addLive(row));
    }
  }

  void _preview(ChatItemView item) {
    final text = switch (item) {
      ChatItemView_Message(:final text) => text,
      ChatItemView_ToolCall(:final summary) ||
      ChatItemView_ToolResult(:final summary) => summary,
      ChatItemView_Unknown() => null,
    };
    if (text != null && text.isNotEmpty) {
      final newline = text.indexOf('\n');
      widget.onPreview(newline < 0 ? text : text.substring(0, newline));
    }
  }

  void _addLive(_Row row) {
    final overflow = _exceeds(1, row.bytes);
    if (overflow &&
        (_showingOlder ||
            _loading ||
            (_scroll.hasClients && _scroll.position.extentBefore > 1))) {
      _detached = true;
      return;
    }
    if (overflow && _items.firstOrNull?.cursor == row.cursor) {
      _items.last.truncated = true;
      return;
    }
    final follows = !_scroll.hasClients || _scroll.position.extentBefore < 1;
    if (follows && _pivot == _items.length) {
      _pivot++;
    } else if (follows) {
      final scroll = _scroll;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && identical(_scroll, scroll) && scroll.hasClients) {
          scroll.jumpTo(scroll.position.minScrollExtent);
        }
      });
    }
    _items.add(row);
    _bytes += row.bytes;
    while (_exceeds(0, 0)) {
      final cursor = _items.first.cursor;
      do {
        _bytes -= _items.removeAt(0).bytes;
        if (_pivot > 0) _pivot--;
      } while (_items.firstOrNull?.cursor == cursor);
    }
    if (overflow && !_legacy) _before = _items.firstOrNull?.cursor;
  }

  bool _exceeds(int rows, int bytes) =>
      _items.length + rows > (_legacy ? _pageRows : _maxRows) ||
      _bytes + bytes > _maxBytes;

  void _scrolled() {
    if (_scroll.position.extentAfter < 1 && !_pageError) unawaited(_earlier());
  }

  void _earlierPressed() {
    if (_exceeds(_pageRows, _pageBytes) && _scroll.hasClients) {
      final position = _scroll.position;
      if (position.extentAfter >= 1) {
        // Show the oldest rows before dropping newer rows to make room.
        _scroll.jumpTo(position.maxScrollExtent);
        return;
      }
    }
    unawaited(_earlier());
  }

  Future<void> _earlier() async {
    final before = _before;
    if (!widget.online || _loading || before == null) return;
    final generation = _generation;
    setState(() {
      _loading = true;
      _pageError = false;
    });
    try {
      final page = _Page(
        await widget.rpc(
          (rpc) =>
              rpc.chatHistory(id: widget.id, before: before, session: _session),
        ),
      );
      if (!_current(generation) || _before != before) return;
      if (page.session != _session ||
          (page.before != null && page.before! >= before)) {
        throw const FormatException('Invalid continuation');
      }
      setState(() => _prepend(page));
    } catch (error) {
      if (!_current(generation)) return;
      setState(() {
        if (error is RpcFailure && error.message == 'stale_chat_history') {
          _clear();
          _restart();
        } else {
          _pageError = true;
        }
      });
    } finally {
      if (_current(generation)) setState(() => _loading = false);
    }
  }

  void _prepend(_Page page) {
    if (_exceeds(page.rows.length, page.bytes)) {
      if (_scroll.hasClients && _scroll.position.extentAfter > 1) return;
      if (_scroll.hasClients) {
        final position = _scroll.position;
        // The new center is the old upper edge. Preserve its viewport offset.
        _moveCenter(-position.viewportDimension - position.extentAfter);
      }
      _pivot = 0;
      _detached = true;
      while (_exceeds(page.rows.length, page.bytes)) {
        _bytes -= _items.removeLast().bytes;
      }
    }
    _items.insertAll(0, page.rows);
    _bytes += page.bytes;
    _pivot += page.rows.length;
    _before = page.before;
    _showingOlder |= page.rows.isNotEmpty;
  }

  void _moveCenter(double offset) {
    final old = _scroll..removeListener(_scrolled);
    _scroll = ScrollController(
      initialScrollOffset: offset,
      keepScrollOffset: false,
    )..addListener(_scrolled);
    WidgetsBinding.instance.addPostFrameCallback((_) => old.dispose());
  }

  @override
  void dispose() {
    _generation++;
    unawaited(_close());
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final copy = AppLocalizations.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        if (_feedError)
          TextButton(
            onPressed: widget.online ? () => setState(_restart) : null,
            child: Text(copy.m2_history_unavailable),
          ),
        if (_legacy && _items.length == _pageRows)
          Text(copy.m2_history_terminal, style: KrillType.mobileMeta),
        if (_before != null || _detached)
          Wrap(
            alignment: WrapAlignment.spaceBetween,
            children: [
              if (_before != null)
                TextButton(
                  onPressed: widget.online && !_loading
                      ? _earlierPressed
                      : null,
                  child: Text(
                    _pageError ? copy.common_retry : copy.m2_history_earlier,
                  ),
                ),
              if (_detached)
                TextButton(
                  onPressed: widget.online
                      ? () => setState(() {
                          _clear();
                          _restart();
                        })
                      : null,
                  child: Text(copy.m2_history_latest),
                ),
            ],
          ),
        Expanded(
          child: _items.isEmpty
              ? Center(child: Text(copy.m2_empty_title))
              : CustomScrollView(
                  key: ObjectKey(_scroll),
                  controller: _scroll,
                  reverse: true,
                  center: _center,
                  slivers: [
                    if (_pivot < _items.length)
                      _rows(_pivot, _items.length, false),
                    const SliverToBoxAdapter(key: _center),
                    if (_pivot > 0) _rows(0, _pivot, true),
                  ],
                ),
        ),
      ],
    );
  }

  Widget _rows(int start, int end, bool reverse) {
    return SliverPadding(
      padding: const EdgeInsets.symmetric(horizontal: KrillSpace.mobileEdge),
      sliver: SliverList.builder(
        itemCount: end - start,
        itemBuilder: (context, index) {
          final row = _items[reverse ? end - index - 1 : start + index];
          // An item type from a newer daemon has nothing to show yet.
          if (row.item is ChatItemView_Unknown) return const SizedBox.shrink();
          return Padding(
            key: ObjectKey(row),
            padding: const EdgeInsets.only(bottom: 12),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                if (!row.truncated || !_emptyMessage(row.item))
                  ChatMessage(item: row.item),
                if (row.truncated)
                  Text(
                    AppLocalizations.of(context).m2_history_truncated,
                    style: KrillType.mobileMeta,
                  ),
              ],
            ),
          );
        },
      ),
    );
  }
}

bool _emptyMessage(ChatItemView item) =>
    item is ChatItemView_Message && item.text.isEmpty;

class _Row {
  _Row(this.cursor, this.item, {required this.truncated, required this.bytes});

  factory _Row.fromView(ChatRowView row) => _Row(
    row.cursor,
    row.item,
    truncated: row.truncated,
    bytes: _itemBytes(row.item),
  );

  /// Reads one live `entry` event line from the chat stream.
  factory _Row.fromEvent(JsonObject event, {required int bytes}) => _Row(
    event['cursor'] as int,
    _liveItem(event['item'] as JsonObject),
    truncated: event['truncated'] == true,
    bytes: bytes,
  );

  final int cursor;
  final ChatItemView item;
  final int bytes;
  bool truncated;
}

// Rows from a page are measured by their text; live rows by their line.
int _itemBytes(ChatItemView item) =>
    64 +
    switch (item) {
      ChatItemView_Message(:final text) => utf8.encode(text).length,
      ChatItemView_ToolCall(:final name, :final summary) =>
        utf8.encode(name).length + utf8.encode(summary).length,
      ChatItemView_ToolResult(:final name, :final summary) =>
        utf8.encode(name ?? '').length + utf8.encode(summary).length,
      ChatItemView_Unknown(:final kind) => utf8.encode(kind).length,
    };

ChatItemView _liveItem(JsonObject item) => switch (item['type']) {
  'message' => ChatItemView.message(
    role: item['role'] == 'user' ? ChatRoleView.user : ChatRoleView.assistant,
    text: item['text'] as String,
  ),
  'tool_call' => ChatItemView.toolCall(
    name: item['name'] as String? ?? '',
    summary: item['summary'] as String? ?? '',
  ),
  'tool_result' => ChatItemView.toolResult(
    name: item['name'] as String?,
    summary: item['summary'] as String? ?? '',
  ),
  final String kind => ChatItemView.unknown(kind: kind),
  _ => const ChatItemView.unknown(kind: ''),
};

class _Page {
  /// Throws [FormatException] when the daemon sent no resume cursor or
  /// session, as the screen cannot continue the transcript without them.
  _Page(ChatPageView view)
    : rows = view.entries.map(_Row.fromView).toList(),
      before = view.before,
      resume =
          view.resume ?? (throw const FormatException('Missing resume cursor')),
      session =
          view.session ?? (throw const FormatException('Missing session'));

  final List<_Row> rows;
  final int? before;
  final int resume;
  final String session;
  int get bytes => rows.fold(0, (bytes, row) => bytes + row.bytes);
}
