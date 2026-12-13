import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/wiki/share_intake.dart';
import 'package:material_ui/material_ui.dart';

import 'package:krill_app/src/rust/api/wiki.dart';

import '../support/fake_inbox.dart';

const _channel = MethodChannel('dev.krill.app/share');
const _codec = StandardMethodCodec();
const _link = 'https://example.com';

void main() {
  final binding = TestWidgetsFlutterBinding.ensureInitialized();
  final messenger = binding.defaultBinaryMessenger;
  late Map<String, Object?>? initial;
  late int initialCalls;

  setUp(() {
    initial = null;
    initialCalls = 0;
    messenger.setMockMethodCallHandler(_channel, (call) async {
      expect(call.method, 'initial');
      initialCalls++;
      return initial;
    });
  });

  tearDown(() => messenger.setMockMethodCallHandler(_channel, null));

  Future<void> share(Map<String, Object?> data) =>
      messenger.handlePlatformMessage(
        _channel.name,
        _codec.encodeMethodCall(MethodCall('shared', data)),
        null,
      );

  ShareIntake intake() {
    final intake = ShareIntake(() => fail('Unexpected size error'));
    addTearDown(intake.dispose);
    return intake;
  }

  test('single_https_line_becomes_url', () async {
    initial = {'kind': 'text', 'name': 'Example', 'text': '  $_link\n'};
    final draft = await intake().initial();
    expect(draft?.kind, 'url');
    expect(draft?.url, _link);
    expect(draft?.name, 'Example');
  });

  test('multi_line_text_stays_text', () async {
    final next = intake().drafts.first;
    await share({'kind': 'text', 'name': '', 'text': '$_link\nNotes'});
    final draft = await next;
    expect(draft.kind, 'text');
    expect(draft.text, '$_link\nNotes');
    expect(draft.name, isNotEmpty);
  });

  test('initial_share_consumed_once', () async {
    initial = {'kind': 'text', 'name': '', 'text': 'Memo'};
    final source = intake();
    expect(await source.initial(), isNotNull);
    expect(await source.initial(), isNull);
    expect(initialCalls, 1);
  });

  Future<BuildContext> mount(WidgetTester tester) async {
    late BuildContext context;
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        locale: const Locale('ko'),
        home: Scaffold(
          body: Builder(
            builder: (inner) {
              context = inner;
              return const SizedBox();
            },
          ),
        ),
      ),
    );
    return context;
  }

  testWidgets('file_becomes_base64', (tester) async {
    final context = await mount(tester);
    final inbox = FakeInbox();
    inbox.session.reply<void>(#wikiAdd, (_) => null);
    addTearDown(inbox.dispose);
    final subscription = intake().drafts.listen(
      (draft) => showSharedWikiDraft(context, draft, [
        (name: 'Desktop', rpc: inbox.rpc),
      ]),
    );
    addTearDown(subscription.cancel);
    await share({
      'kind': 'file',
      'name': 'notes.txt',
      'bytes': Uint8List.fromList([0, 1, 255]),
    });
    await tester.pumpAndSettle();
    expect(find.text('notes.txt'), findsWidgets);
    await tester.tap(find.text('넣기'));
    await tester.pumpAndSettle();
    final add = inbox.calls(#wikiAdd).single;
    expect(
      add[#input],
      isA<WikiAddInput_File>()
          .having((input) => input.name, 'name', 'notes.txt')
          .having((input) => input.content, 'content', [0, 1, 255]),
    );
  });

  testWidgets('too_large_shows_limit_text', (tester) async {
    final context = await mount(tester);
    final source = ShareIntake(() => showShareLimit(context));
    addTearDown(source.dispose);
    final subscription = source.drafts.listen(
      (_) => fail('Oversized files must not become drafts'),
    );
    addTearDown(subscription.cancel);
    await share({'kind': 'too_large', 'name': 'huge.pdf'});
    await tester.pump();
    expect(find.text('12 MB까지 넣을 수 있어요'), findsOneWidget);
    expect(find.text('위키에 넣기'), findsNothing);
  });

  testWidgets('picks_machine_when_several', (tester) async {
    final context = await mount(tester);
    final first = FakeInbox();
    final second = FakeInbox();
    second.session.reply<void>(#wikiAdd, (_) => null);
    addTearDown(first.dispose);
    addTearDown(second.dispose);
    final subscription = intake().drafts.listen(
      (draft) => showSharedWikiDraft(context, draft, [
        (name: 'Desktop', rpc: first.rpc),
        (name: 'Laptop', rpc: second.rpc),
      ]),
    );
    addTearDown(subscription.cancel);
    await share({'kind': 'text', 'name': 'Memo', 'text': 'Notes'});
    await tester.pumpAndSettle();
    final submit = find.widgetWithText(FilledButton, '넣기');
    expect(tester.widget<FilledButton>(submit).onPressed, isNull);
    expect(find.text('컴퓨터 선택'), findsOneWidget);
    await tester.tap(find.byType(DropdownButton<int>));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Laptop').last);
    await tester.pumpAndSettle();
    await tester.tap(submit);
    await tester.pumpAndSettle();
    expect(first.session.calls, isEmpty);
    expect(second.calls(#wikiAdd), hasLength(1));
  });
}
