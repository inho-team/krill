import 'package:material_ui/material_ui.dart';

import '../../../theme/tokens.dart';
import 'editor_geometry.dart';

Offset placePopup({
  required Rect anchor,
  required Size size,
  required Rect bounds,
  double gap = 4,
  bool preferAbove = false,
}) {
  if (size.width > bounds.width || size.height > bounds.height) {
    return bounds.topLeft;
  }
  final below = anchor.bottom + gap;
  final above = anchor.top - gap - size.height;
  final fitsBelow = below + size.height <= bounds.bottom;
  final fitsAbove = above >= bounds.top;
  final top = (preferAbove && fitsAbove) || !fitsBelow ? above : below;
  return Offset(
    anchor.left.clamp(bounds.left, bounds.right - size.width),
    top.clamp(bounds.top, bounds.bottom - size.height),
  );
}

class PopupLayer {
  PopupLayer({required this.overlay, required this.geometry, this.focus})
    : _scroll = geometry.scroll {
    _scroll.addListener(hideTransient);
    focus?.addListener(_focusChanged);
  }

  final OverlayState overlay;
  final EditorGeometry geometry;
  final FocusNode? focus;
  final Listenable _scroll;
  final _slots = <String, _Popup>{};
  bool _disposed = false;

  void show(String slot, Rect anchor, Widget child) {
    if (_disposed || !overlay.mounted || geometry.bounds.isEmpty) return;
    final existing = _slots[slot];
    if (existing != null) {
      existing.anchor = anchor;
      existing.child = child;
      existing.entry.markNeedsBuild();
      return;
    }
    final popup = _Popup(anchor, child);
    popup.entry = OverlayEntry(
      builder: (_) {
        final render = overlay.context.findRenderObject();
        if (render is! RenderBox || !render.hasSize) {
          return const SizedBox.shrink();
        }
        final topLeft = render.globalToLocal(geometry.bounds.topLeft);
        final bottomRight = render.globalToLocal(geometry.bounds.bottomRight);
        final localAnchor = Rect.fromPoints(
          render.globalToLocal(popup.anchor.topLeft),
          render.globalToLocal(popup.anchor.bottomRight),
        );
        return Positioned.fill(
          child: CustomSingleChildLayout(
            delegate: _PopupLayout(
              localAnchor,
              Rect.fromPoints(topLeft, bottomRight),
              slot == 'signature' || slot == 'rename',
            ),
            child: DecoratedBox(
              decoration: BoxDecoration(
                color: KrillColors.surfacePopover,
                border: Border.all(color: KrillColors.borderDefault),
                borderRadius: BorderRadius.circular(KrillRadius.row),
              ),
              child: Material(
                type: MaterialType.transparency,
                child: popup.child,
              ),
            ),
          ),
        );
      },
    );
    _slots[slot] = popup;
    overlay.insert(popup.entry);
  }

  bool contains(String slot) => _slots.containsKey(slot);

  void hide(String slot) {
    final popup = _slots.remove(slot);
    if (popup == null) return;
    popup.entry.remove();
    popup.entry.dispose();
  }

  void hideTransient() {
    hide('hover');
    hide('menu');
  }

  void _focusChanged() {
    if (focus?.hasFocus == false) hideTransient();
  }

  void hideAll() {
    for (final slot in _slots.keys.toList()) {
      hide(slot);
    }
  }

  void dispose() {
    if (_disposed) return;
    _disposed = true;
    hideAll();
    _scroll.removeListener(hideTransient);
    focus?.removeListener(_focusChanged);
  }
}

class _Popup {
  _Popup(this.anchor, this.child);
  Rect anchor;
  Widget child;
  late final OverlayEntry entry;
}

class _PopupLayout extends SingleChildLayoutDelegate {
  const _PopupLayout(this.anchor, this.bounds, this.preferAbove);
  final Rect anchor, bounds;
  final bool preferAbove;

  @override
  BoxConstraints getConstraintsForChild(BoxConstraints constraints) =>
      BoxConstraints.loose(Size(bounds.width, bounds.height))
          .enforce(constraints.loosen());

  @override
  Offset getPositionForChild(Size size, Size childSize) => placePopup(
    anchor: anchor,
    size: childSize,
    bounds: bounds,
    preferAbove: preferAbove,
  );

  @override
  bool shouldRelayout(_PopupLayout old) =>
      anchor != old.anchor ||
      bounds != old.bounds ||
      preferAbove != old.preferAbove;
}
