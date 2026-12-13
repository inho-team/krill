import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/inbox/inbox_detail.dart';
import 'package:krill_app/inbox/inbox_list.dart';
import 'package:krill_app/inbox/inbox_view.dart';
import 'package:krill_app/inbox/wiki_batch_review.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/widgets/icon_button.dart';
import 'package:krill_app/wiki/wiki_browser.dart';
import 'package:material_ui/material_ui.dart';

import 'desktop_fixture.dart';

void main() {
  testWidgets('narrow_window_uses_single_column', (tester) async {
    final machine = InboxDesktopMachine();
    addTearDown(machine.dispose);
    await _show(tester, machine, width: 679);
    await tester.tap(find.text('Profile proposal'));
    await tester.pumpAndSettle();
    expect(find.byType(InboxList), findsNothing);
    expect(find.byType(InboxDetail), findsOneWidget);
    await tester.tap(_iconButton('Back'));
    await tester.pumpAndSettle();
    expect(find.byType(InboxList), findsOneWidget);
    expect(find.byType(InboxDetail), findsNothing);

    tester.view.physicalSize = const Size(680, 700);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Profile proposal'));
    await tester.pumpAndSettle();
    expect(tester.getSize(find.byType(InboxList)).width, 320);
    expect(tester.getSize(find.byType(InboxDetail)).width, 360);
  });

  testWidgets('pending_banner_opens_batch_review', (tester) async {
    final machine = InboxDesktopMachine();
    addTearDown(machine.dispose);
    await _show(tester, machine, tab: InboxTab.wiki);
    await tester.tap(find.text('Review'));
    await tester.pumpAndSettle();
    expect(find.byType(WikiBrowser), findsNothing);
    expect(tester.widget<InboxDetail>(find.byType(InboxDetail)).item.id, 7);
    expect(
      tester.widget<WikiBatchReview>(find.byType(WikiBatchReview)).batch,
      19,
    );
  });

  testWidgets('pending_banner_opens_batch_review_without_inbox_item', (
    tester,
  ) async {
    final machine = InboxDesktopMachine(includeBatch: false);
    addTearDown(machine.dispose);
    await _show(tester, machine, tab: InboxTab.wiki);
    await tester.tap(find.text('Review'));
    await tester.pumpAndSettle();
    expect(find.byType(WikiBrowser), findsNothing);
    expect(find.byType(InboxDetail), findsNothing);
    expect(
      tester.widget<WikiBatchReview>(find.byType(WikiBatchReview)).batch,
      19,
    );
  });

  testWidgets('closing_view_disposes_models', (tester) async {
    final machine = InboxDesktopMachine();
    addTearDown(machine.dispose);
    await _show(tester, machine);
    final inbox = tester.widget<InboxList>(find.byType(InboxList)).model;
    await tester.tap(find.text('Wiki'));
    await tester.pumpAndSettle();
    final wiki = tester.widget<WikiBrowser>(find.byType(WikiBrowser)).model;
    expect(machine.eventController.hasListener, isTrue);
    await tester.tap(_iconButton('Close Inbox'));
    await tester.pumpAndSettle();
    expect(machine.eventController.hasListener, isFalse);
    expect(() => inbox.addListener(() {}), throwsFlutterError);
    expect(() => wiki.addListener(() {}), throwsFlutterError);
  });

  testWidgets('open_item_selects_the_requested_inbox_detail', (tester) async {
    final machine = InboxDesktopMachine();
    addTearDown(machine.dispose);
    await _show(tester, machine, item: 7);
    expect(tester.widget<InboxDetail>(find.byType(InboxDetail)).item.id, 7);
  });
}

Future<void> _show(
  WidgetTester tester,
  InboxDesktopMachine machine, {
  double width = 800,
  InboxTab tab = InboxTab.inbox,
  int? item,
}) async {
  tester.view.devicePixelRatio = 1;
  tester.view.physicalSize = Size(width, 700);
  addTearDown(tester.view.resetPhysicalSize);
  addTearDown(tester.view.resetDevicePixelRatio);
  var closed = false;
  await tester.pumpWidget(
    KrillApp(
      home: Scaffold(
        body: StatefulBuilder(
          builder: (context, setState) => closed
              ? const SizedBox.shrink()
              : InboxView(
                  machine: machine,
                  initial: tab,
                  openItem: item,
                  onClose: () => setState(() => closed = true),
                ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Finder _iconButton(String label) => find.byWidgetPredicate(
  (widget) => widget is KrillIconButton && widget.label == label,
);
