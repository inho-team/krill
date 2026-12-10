import 'package:material_ui/material_ui.dart';

import '../../desktop/fuzzy.dart';
import '../../desktop/palette.dart';
import '../../l10n/app_localizations.dart';
import '../../model/protocol.dart';
import '../../theme/tokens.dart';
import '../intel/symbols.dart' show editorPathWithin;
import '../search/path_fuzzy.dart';
import 'path_links.dart';

typedef QuickOpenChoice = ({String path, int? line, int? column});

class QuickOpenModel extends ChangeNotifier {
  QuickOpenModel(this.call, {DateTime Function()? clock})
    : _clock = clock ?? DateTime.now;
  final JsonRpc call;
  final DateTime Function() _clock;
  final _recent = <String>[];
  String? _root;
  DateTime? _loaded;
  List<String> _paths = const [];
  List<String> results = const [];
  String query = '';
  bool truncated = false, loading = false;
  int _generation = 0;
  bool _disposed = false;

  void remember(String path) {
    _recent.remove(path);
    _recent.insert(0, path);
    if (_recent.length > 20) _recent.removeLast();
  }

  Future<void> open(String root) async {
    if (_root != root) {
      clear();
      _root = root;
    }
    query = '';
    _filter();
    final loaded = _loaded;
    if (loading ||
        (loaded != null &&
            _clock().difference(loaded) < const Duration(seconds: 30))) {
      return;
    }
    final generation = ++_generation;
    loading = true;
    try {
      final result = await call('search.files', {'root': root});
      if (_disposed || generation != _generation) return;
      _paths = (result['paths'] as List)
          .whereType<String>()
          .take(10000)
          .toList();
      truncated =
          result['truncated'] == true ||
          (result['paths'] as List).length > _paths.length;
      _loaded = _clock();
    } catch (_) {
      // An existing list remains available if refresh fails.
    } finally {
      if (!_disposed && generation == _generation) {
        loading = false;
        _filter();
      }
    }
  }

  void update(String input) {
    query = input;
    _filter();
  }

  void _filter() {
    final root = _root;
    if (root == null) return;
    final needle = parseQuickOpenInput(query).query;
    if (needle.isEmpty) {
      final start = root.endsWith('/') || root.endsWith(r'\')
          ? root.length
          : root.length + 1;
      results = {
        for (final path in _recent)
          if (path.length > start && editorPathWithin(path, root))
            path.substring(start).replaceAll(r'\', '/'),
        ..._paths,
      }.take(50).toList();
    } else {
      final ranked =
          <(int, String)>[
            for (final path in _paths)
              if (scorePath(needle, path) case final rank?) (rank, path),
          ]..sort((a, b) {
            final score = b.$1.compareTo(a.$1);
            return score == 0 ? a.$2.compareTo(b.$2) : score;
          });
      results = ranked.take(50).map((hit) => hit.$2).toList();
    }
    notifyListeners();
  }

  QuickOpenChoice? choice(String path) {
    final root = _root;
    if (root == null) return null;
    final input = parseQuickOpenInput(query);
    return (
      path: resolveEditorPath(root, path),
      line: input.line == null ? null : input.line! - 1,
      column: input.column == null ? null : input.column! - 1,
    );
  }

  void clear() {
    _generation++;
    _root = null;
    _loaded = null;
    _paths = const [];
    results = const [];
    query = '';
    truncated = false;
    loading = false;
    if (!_disposed) notifyListeners();
  }

  @override
  void dispose() {
    _disposed = true;
    clear();
    _recent.clear();
    super.dispose();
  }
}

class QuickOpen extends StatefulWidget {
  const QuickOpen({super.key, required this.model});
  final QuickOpenModel model;

  @override
  State<QuickOpen> createState() => _QuickOpenState();
}

class _QuickOpenState extends State<QuickOpen> {
  int _current = 0;
  final _scroll = ScrollController();

  @override
  void initState() {
    super.initState();
    widget.model.addListener(_changed);
  }

  void _changed() {
    setState(() => _current = 0);
    if (_scroll.hasClients) _scroll.jumpTo(0);
  }

  void _move(int step) {
    final count = widget.model.results.length;
    if (count == 0) return;
    setState(() => _current = (_current + step) % count);
    if (!_scroll.hasClients) return;
    final at = _current * KrillSizes.rowMenu;
    if (at < _scroll.offset ||
        at + KrillSizes.rowMenu >
            _scroll.offset + _scroll.position.viewportDimension) {
      _scroll.jumpTo(at.clamp(0, _scroll.position.maxScrollExtent));
    }
  }

  void _accept(String relative) {
    if (widget.model.choice(relative) case final choice?) {
      Navigator.pop(context, choice);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final model = widget.model;
    final results = model.results;
    final needle = parseQuickOpenInput(model.query).query;
    return SearchPopup(
      title: l10n.editor_quick_open,
      closeLabel: l10n.common_close,
      inputLabel: l10n.editor_quick_open,
      placeholder: l10n.editor_quick_open_query,
      onClose: () => Navigator.pop(context),
      onChanged: model.update,
      onMove: _move,
      onAccept: () {
        if (results.elementAtOrNull(_current) case final result?) {
          _accept(result);
        }
      },
      body: ListView.builder(
        shrinkWrap: true,
        controller: _scroll,
        itemExtent: KrillSizes.rowMenu,
        itemCount: results.length,
        itemBuilder: (context, index) {
          final path = results[index];
          final name = editorBasename(path);
          final folder = path.length == name.length
              ? null
              : path.substring(0, path.length - name.length - 1);
          return PopupResultRow(
            title: name,
            detail: folder,
            selected: index == _current,
            match: fuzzyMatch(needle, name) ?? const FuzzyMatch(0, []),
            onTap: () => _accept(path),
          );
        },
      ),
      footer: model.truncated ? l10n.editor_quick_open_truncated : null,
    );
  }

  @override
  void dispose() {
    widget.model.removeListener(_changed);
    _scroll.dispose();
    super.dispose();
  }
}
