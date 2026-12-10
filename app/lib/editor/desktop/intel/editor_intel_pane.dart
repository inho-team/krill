import 'dart:async';

import 'package:flutter/foundation.dart' show defaultTargetPlatform;
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import '../../../theme/tokens.dart';
import '../../document.dart';
import '../../intel/intel_document.dart';
import '../../intel/line_decorations.dart';
import '../../intel/word_range.dart';
import 'completion_controller.dart';
import 'completion_overlay.dart';
import 'desktop_intel_session.dart';
import 'editor_geometry.dart';
import 'popup_layer.dart';

class EditorIntelPane {
  EditorIntelPane({
    required this.session,
    required this.document,
    required this.focus,
    required GlobalKey<CodeEditorState> editorKey,
    required OverlayState overlay,
  }) : doc = EditorDocumentIntel(document, session.bridge),
       geometry = ReEditorGeometry(editorKey, document) {
    detach = session.attach(document, doc);
    decorations = IntelDecorations(
      doc: doc,
      diagnostics: session.diagnostics,
      syntax: KrillEditorColors.syntax.map(
        (kind, color) => MapEntry(kind, TextStyle(color: color)),
      ),
    );
    popups = PopupLayer(overlay: overlay, geometry: geometry, focus: focus);
    completion = CompletionController(
      client: session.client,
      bridge: session.bridge,
      caps: session.caps,
      status: session.status,
      doc: doc,
    );
    completion.state.addListener(_showCompletion);
    _changes = doc.changes.listen(_edited);
    document.controller.addListener(_selectionChanged);
    _caretRevision = doc.revision;
    focus.addListener(_focusChanged);
    FocusManager.instance.addEarlyKeyEventHandler(_onKey);
  }

  final DesktopIntelSession session;
  final EditorDocument document;
  final IntelDocument doc;
  final FocusNode focus;
  final EditorGeometry geometry;
  late final CompletionController completion;
  late final IntelDecorations decorations;
  late final PopupLayer popups;
  late final VoidCallback detach;
  late final StreamSubscription<DocChangeBatch> _changes;
  late int _caretRevision;

  void _edited(DocChangeBatch batch) {
    if (!focus.hasFocus || !batch.local || batch.changes.length != 1) {
      completion.dismiss();
      return;
    }
    final change = batch.changes.single;
    final range = change.range;
    if (range != null && comparePositions(range.start, range.end) == 0) {
      completion.onUserInput(change.text);
    } else {
      completion.dismiss();
    }
  }

  void _selectionChanged() {
    final revision = doc.revision;
    if (revision == _caretRevision) completion.caretMoved();
    _caretRevision = revision;
  }

  void _focusChanged() {
    if (!focus.hasFocus) completion.dismiss();
  }

  void _showCompletion() {
    final state = completion.state.value;
    final anchor = geometry.caretRect();
    if (state == null || anchor == null || !focus.hasFocus) {
      popups.hide('completion');
      return;
    }
    final onLeft =
        anchor.left + 780 > geometry.bounds.right &&
        anchor.left - 360 >= geometry.bounds.left;
    popups.show(
      'completion',
      onLeft ? anchor.translate(-360, 0) : anchor,
      CompletionOverlay(
        state: state,
        docsOnLeft: onLeft,
        onChoose: (index) {
          completion.select(index);
          unawaited(_accept(replace: false));
        },
      ),
    );
  }

  Future<void> _accept({required bool replace}) async {
    try {
      await completion.accept(replace: replace);
    } catch (_) {
      // The document or the edit can become unavailable before acceptance.
    }
  }

  KeyEventResult _onKey(KeyEvent event) {
    if (!focus.hasFocus ||
        event is KeyUpEvent ||
        document.controller.isComposing ||
        session.disposed) {
      return KeyEventResult.ignored;
    }
    final key = event.logicalKey;
    final keyboard = HardwareKeyboard.instance;
    if (doc.editable &&
        ((key == LogicalKeyboardKey.space && keyboard.isControlPressed) ||
            (key == LogicalKeyboardKey.keyI &&
                (defaultTargetPlatform == TargetPlatform.macOS
                    ? keyboard.isMetaPressed
                    : keyboard.isControlPressed)))) {
      completion.triggerManually();
      return KeyEventResult.handled;
    }
    if (completion.state.value == null) return KeyEventResult.ignored;
    if (keyboard.isAltPressed ||
        keyboard.isMetaPressed ||
        keyboard.isControlPressed) {
      return KeyEventResult.ignored;
    }
    switch (key) {
      case LogicalKeyboardKey.arrowUp:
        completion.move(-1);
      case LogicalKeyboardKey.arrowDown:
        completion.move(1);
      case LogicalKeyboardKey.enter:
      case LogicalKeyboardKey.tab:
        unawaited(_accept(replace: key == LogicalKeyboardKey.tab));
      case LogicalKeyboardKey.escape:
        completion.dismiss();
      default:
        return KeyEventResult.ignored;
    }
    return KeyEventResult.handled;
  }

  void dispose() {
    FocusManager.instance.removeEarlyKeyEventHandler(_onKey);
    focus.removeListener(_focusChanged);
    document.controller.removeListener(_selectionChanged);
    unawaited(_changes.cancel());
    completion.state.removeListener(_showCompletion);
    completion.dispose();
    popups.dispose();
    decorations.dispose();
    detach();
  }
}
