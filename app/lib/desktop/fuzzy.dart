int? score(String query, String text) => fuzzyMatch(query, text)?.score;

class FuzzyMatch {
  const FuzzyMatch(this.score, this.positions);

  final int score;
  final List<int> positions;
}

FuzzyMatch? fuzzyMatch(String query, String text) {
  final needle = query.trim().toLowerCase().runes.toList();
  final haystack = text.toLowerCase().runes.toList();
  if (needle.isEmpty) return const FuzzyMatch(0, []);
  if (needle.length > haystack.length) return null;

  for (var start = 0; start + needle.length <= haystack.length; start++) {
    var length = 0;
    while (length < needle.length &&
        haystack[start + length] == needle[length]) {
      length++;
    }
    if (length == needle.length) {
      final bonus = start == 0 ? 200 : 100 - start.clamp(0, 40);
      return FuzzyMatch(
        bonus + length,
        List.generate(length, (offset) => start + offset),
      );
    }
  }

  final positions = <int>[];
  for (var i = 0; i < haystack.length; i++) {
    if (haystack[i] != needle[positions.length]) continue;
    positions.add(i);
    if (positions.length == needle.length) {
      final gaps = positions.last - positions.first + 1 - positions.length;
      return FuzzyMatch(
        45 - gaps.clamp(0, 30) - positions.first.clamp(0, 10),
        positions,
      );
    }
  }
  return null;
}
