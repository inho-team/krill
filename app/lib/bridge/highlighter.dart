import 'package:krill_app/src/rust/api/editor.dart';

extension HighlighterLifecycle on Highlighter {
  /// Releases the document and disposes its Rust handle.
  void close() {
    if (isDisposed) return;
    try {
      release();
    } finally {
      dispose();
    }
  }
}
