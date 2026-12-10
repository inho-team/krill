part of re_editor;

/// A find or fold calculation can run while one newer request is waiting.
class _CodeCompute<Req, Res> {
  final String name;
  final ComputeCallback<Req, Res> computeCallback;
  ({Req request, void Function(Res) onResult})? _next;
  bool _running = false;
  bool _closed = false;

  _CodeCompute(this.name, this.computeCallback);

  void run(Req request, void Function(Res) onResult) {
    if (_closed) return;
    _next = (request: request, onResult: onResult);
    if (!_running) unawaited(_drain());
  }

  Future<void> _drain() async {
    _running = true;
    try {
      var next = _next;
      while (next != null) {
        _next = null;
        final result = await compute(
          computeCallback,
          next.request,
          debugLabel: name,
        );
        if (!_closed && _next == null) next.onResult(result);
        next = _next;
      }
    } finally {
      _running = false;
    }
  }

  void close() {
    _closed = true;
    _next = null;
  }
}
