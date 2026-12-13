import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/inbox/inbox_detail.dart';
import 'package:krill_app/inbox/inbox_model.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/src/rust/api/inbox/views.dart';
import 'package:material_ui/material_ui.dart';

import '../support/fake_inbox.dart';

final _item = inboxItem(
  1,
  title: 'Edit rejected',
  body: 'The owner kept its version',
  wikiEditId: '12',
);

void main() {
  late FakeInbox inbox;

  setUp(() {
    inbox = FakeInbox();
    inbox.session
      ..reply<InboxItemView>(#inboxShow, (_) => _item)
      ..reply<void>(#wikiEditResolve, (_) => null);
  });
  tearDown(() => inbox.dispose());

  Future<void> open(WidgetTester tester) async {
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        locale: const Locale('en'),
        home: Scaffold(
          body: InboxDetail(
            item: _item,
            rpc: inbox.rpc,
            events: inbox.events.stream,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
  }

  test('edit_item_needs_review', () {
    expect(_item.needsReview, isTrue);
    expect(inboxItem(2, wikiEditId: '3', doneAt: 5).needsReview, isFalse);
  });

  testWidgets('keep_resolves_without_confirmation', (tester) async {
    await open(tester);
    await tester.tap(find.text('Keep local edit'));
    await tester.pumpAndSettle();
    expect(inbox.calls(#wikiEditResolve), [
      {#id: '12', #revert: false},
    ]);
  });

  testWidgets('revert_waits_for_confirmation', (tester) async {
    await open(tester);
    await tester.tap(find.text('Restore owner’s version'));
    await tester.pumpAndSettle();
    expect(inbox.calls(#wikiEditResolve), isEmpty);
    await tester.tap(
      find.widgetWithText(FilledButton, 'Restore owner’s version'),
    );
    await tester.pumpAndSettle();
    expect(inbox.calls(#wikiEditResolve), [
      {#id: '12', #revert: true},
    ]);
  });
}
