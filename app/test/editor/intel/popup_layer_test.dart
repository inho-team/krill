import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/editor_geometry.dart';
import 'package:krill_app/editor/desktop/intel/popup_layer.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:material_ui/material_ui.dart';

class _Geometry implements EditorGeometry {
  @override
  final ValueNotifier<int> scroll = ValueNotifier(0);
  @override
  Rect get bounds => const Rect.fromLTWH(0, 0, 800, 600);
  @override
  Rect? caretRect() => null;
  @override
  double? lineEndX(int docLine) => null;
  @override
  Pos? positionAt(Offset global) => null;
  @override
  Rect? rangeRect(DocRange range) => null;
  @override
  ({int first, int last})? get visibleLines => null;
}

void main() {
  const bounds = Rect.fromLTWH(0, 0, 1280, 768);
  const size = Size(420, 240);
  const anchor = Rect.fromLTWH(20, 30, 0, 16);

  test('popup_below_anchor_when_room', () {
    expect(
      placePopup(anchor: anchor, size: size, bounds: bounds),
      const Offset(20, 50),
    );
  });

  test('popup_flips_above_at_bottom_edge', () {
    const nearBottom = Rect.fromLTWH(840, 746, 0, 15);
    final at = placePopup(anchor: nearBottom, size: size, bounds: bounds);
    expect(at.dy + size.height, lessThanOrEqualTo(nearBottom.top - 4));
  });

  test('popup_shifts_left_at_right_edge', () {
    final at = placePopup(
      anchor: anchor.shift(const Offset(1213, 0)),
      size: size,
      bounds: bounds,
    );
    expect(at.dx + size.width, 1280);
  });

  test('popup_larger_than_bounds_clamps_to_top_left', () {
    const area = Rect.fromLTWH(12, 30, 140, 100);
    expect(placePopup(anchor: anchor, size: size, bounds: area), area.topLeft);
  });

  testWidgets('scroll_hides_hover_and_menu_slots', (tester) async {
    final geometry = _Geometry();
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(body: SizedBox(key: Key('editor'))),
      ),
    );
    final overlay = Overlay.of(tester.element(find.byKey(const Key('editor'))));
    final popups = PopupLayer(overlay: overlay, geometry: geometry);
    popups.show('hover', anchor, const Text('Hover'));
    popups.show('menu', anchor, const Text('Menu'));
    popups.show('completion', anchor, const Text('Completion'));
    await tester.pump();
    expect(find.text('Hover'), findsOneWidget);
    expect(find.text('Menu'), findsOneWidget);
    geometry.scroll.value++;
    await tester.pump();
    expect(find.text('Hover'), findsNothing);
    expect(find.text('Menu'), findsNothing);
    expect(find.text('Completion'), findsOneWidget);
    popups.dispose();
    geometry.scroll.dispose();
    await tester.pump();
  });
}
