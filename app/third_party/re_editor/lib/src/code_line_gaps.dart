part of re_editor;

/// Additional fixed-height rows anchored before unfolded document lines.
class CodeLineGaps extends ChangeNotifier {
  final List<int> _lines = [];
  final List<int> _totals = [];
  Map<int, int> _rowsBefore = const {};
  void Function(Canvas canvas, Rect rect, int line, int row)? _paint;

  Map<int, int> get rowsBefore => _rowsBefore;
  set rowsBefore(Map<int, int> value) {
    final entries =
        value.entries
            .where((entry) => entry.key >= 0 && entry.value > 0)
            .toList()
          ..sort((a, b) => a.key.compareTo(b.key));
    final rows = Map<int, int>.fromEntries(entries);
    if (mapEquals(_rowsBefore, rows)) return;
    _rowsBefore = Map.unmodifiable(rows);
    _lines.clear();
    _totals.clear();
    var total = 0;
    for (final entry in entries) {
      _lines.add(entry.key);
      _totals.add(total += entry.value);
    }
    notifyListeners();
  }

  void Function(Canvas canvas, Rect rect, int line, int row)? get paint =>
      _paint;
  set paint(void Function(Canvas canvas, Rect rect, int line, int row)? value) {
    if (_paint == value) return;
    _paint = value;
    notifyListeners();
  }

  int _through(int line) {
    var low = 0;
    var high = _lines.length;
    while (low < high) {
      final mid = (low + high) ~/ 2;
      if (_lines[mid] <= line) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }
    return low == 0 ? 0 : _totals[low - 1];
  }
}
