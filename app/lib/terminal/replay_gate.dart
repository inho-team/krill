import 'dart:math' as math;

class ReplayGate {
  ReplayGate(int replayBytes) : _remaining = math.max(0, replayBytes);

  int _remaining;

  int get remaining => _remaining;
  bool get replaying => _remaining > 0;

  void consumed(int n) {
    assert(n >= 0);
    _remaining = math.max(0, _remaining - n);
  }
}
