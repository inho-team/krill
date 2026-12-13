import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/mobile/changes_screen.dart';
import 'package:krill_app/editor/mobile/file_screen.dart';
import 'package:krill_app/editor/mobile/mobile_doc.dart';
import 'package:krill_app/editor/syntax.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/api/doc.dart' show HolderView;
import 'package:material_ui/material_ui.dart';

import 'changes_screen_test.dart'
    show
        makeTestFleet,
        origin,
        replyStatus,
        status,
        stubScmReads,
        testApp,
        testFleet;
import '../../support/fake_scm.dart' show entryView;
import 'diff_screen_test.dart'
    show absolute, diffDaemon, documentReply, MobileFakeHighlighter;
import 'fake_editor_daemon.dart';

const mac = {'conn': '3', 'device': 'MacBook'};

Future<void> mountFile(
  WidgetTester tester,
  FakeEditorDaemon daemon, {
  SyntaxHighlighterFactory? syntax,
}) async {
  final fleet = await testFleet(daemon);
  await tester.pumpWidget(
    testApp(
      FileScreen(
        fleet: fleet,
        machineId: 'host',
        root: '/workspace',
        path: absolute,
        origin: origin,
        syntax: syntax ?? (_, _) async => null,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

Finder code(String text) => find.text(text, findRichText: true);

void main() {
  test('mobile_doc_opens_without_lease', () async {
    final daemon = diffDaemon();
    addTearDown(daemon.dispose);
    final doc = await MobileDoc.open(
      daemon,
      absolute,
      syntax: (_, _) async => null,
    );
    addTearDown(doc.close);
    expect(doc.doc.leasedByMe, isFalse);
    expect(daemon.calls.map((call) => call.$1), ['doc.open']);
  });

  testWidgets('live_changes_from_other_device_appear', (tester) async {
    final daemon = diffDaemon();
    daemon.replies['doc.open'] = (_) => documentReply(lease: mac, version: 3);
    final highlight = MobileFakeHighlighter();
    await mountFile(tester, daemon, syntax: (_, _) async => highlight);
    daemon.emitDoc({
      'path': absolute,
      'version': 4,
      'kind': 'changed',
      'dirty': true,
      'changes': [
        {'text': 'updated'},
      ],
    });
    await tester.pumpAndSettle();
    expect(code('updated'), findsOneWidget);
    expect(highlight.edits.single.single.text, 'updated');
    expect(highlight.editVersions, [1]);
  });

  testWidgets('changed_without_changes_resyncs_view', (tester) async {
    final daemon = diffDaemon();
    await mountFile(tester, daemon);
    daemon.replies['doc.open'] = (_) =>
        documentReply(text: 'refreshed', version: 2);
    daemon.emitDoc({
      'path': absolute,
      'version': 2,
      'kind': 'changed',
      'dirty': true,
      'changes': null,
    });
    await tester.pumpAndSettle();
    expect(code('refreshed'), findsOneWidget);
    expect(daemon.calls.where((call) => call.$1 == 'doc.open'), hasLength(2));
  });

  testWidgets('lease_banner_names_other_device', (tester) async {
    final daemon = diffDaemon();
    daemon.replies['doc.open'] = (_) => documentReply(lease: mac);
    await mountFile(tester, daemon);
    expect(find.text('MacBook is editing this file'), findsOneWidget);
  });

  testWidgets('local_lease_names_the_paired_computer', (tester) async {
    final daemon = diffDaemon();
    daemon.replies['doc.open'] = (_) =>
        documentReply(lease: {'conn': '3', 'device': 'local'});
    await mountFile(tester, daemon);
    expect(find.text('Server is editing this file'), findsOneWidget);
  });

  testWidgets('same_device_name_other_conn_shows_banner', (tester) async {
    final daemon = diffDaemon();
    daemon.replies['doc.open'] = (_) =>
        documentReply(lease: {'conn': '3', 'device': 'iPhone'});
    await mountFile(tester, daemon);
    expect(find.text('iPhone is editing this file'), findsOneWidget);
  });

  testWidgets('too_large_and_binary_and_forbidden_states', (tester) async {
    final large = diffDaemon();
    large.replies['doc.open'] = (_) => documentReply(readOnly: true);
    await mountFile(tester, large);
    expect(
      find.text('This large file opened in read-only mode'),
      findsOneWidget,
    );
    for (final (error, label) in [
      ('fs_binary', 'Binary files cannot be opened'),
      ('fs_forbidden', 'Files outside this folder cannot be opened'),
      ('fs_too_large', 'This file is too large to open'),
    ]) {
      await tester.pumpWidget(const SizedBox());
      final daemon = diffDaemon();
      daemon.replies['doc.open'] = (_) => throw RpcFailure(-32020, error);
      await mountFile(tester, daemon);
      expect(find.text(label), findsOneWidget);
    }
  });

  testWidgets('disk_deleted_shows_banner', (tester) async {
    final daemon = diffDaemon();
    await mountFile(tester, daemon);
    daemon.emitDoc({
      'path': absolute,
      'version': 1,
      'kind': 'disk',
      'disk_hash': null,
    });
    await tester.pumpAndSettle();
    expect(find.text('This file was deleted from disk'), findsOneWidget);
    expect(code('after'), findsOneWidget);
  });

  testWidgets('renamed_event_updates_title', (tester) async {
    final daemon = diffDaemon();
    await mountFile(tester, daemon);
    daemon.emitDoc({
      'path': absolute,
      'version': 1,
      'kind': 'renamed',
      'new_path': '/workspace/src/new.rs',
    });
    await tester.pumpAndSettle();
    expect(find.text('new.rs'), findsOneWidget);
    expect(find.text('src/new.rs'), findsOneWidget);
  });

  test('pause_sends_nothing_resume_reopens', () async {
    final first = diffDaemon();
    final second = diffDaemon();
    final (fleet, store) = await makeTestFleet([first, second]);
    addTearDown(() {
      fleet.dispose();
      store.dispose();
    });
    final rpc = MobileEditorRpc(fleet, 'host');
    addTearDown(rpc.dispose);
    final doc = await MobileDoc.open(
      first,
      absolute,
      rpc: rpc,
      syntax: (_, _) async => null,
    );
    addTearDown(doc.close);
    fleet.pause();
    expect(doc.connected, isFalse);
    expect(first.calls.map((record) => record.$1), ['doc.open']);
    final reopened = <(int, HolderView?)>[];
    doc.onReopened = (version, lease) => reopened.add((version, lease));
    await fleet.resume();
    await Future<void>.delayed(Duration.zero);
    expect(doc.connected, isTrue);
    expect(second.calls.map((record) => record.$1), ['doc.open']);
    expect(reopened, [(1, null)]);
  });

  test('close_sends_doc_close_once', () async {
    final daemon = diffDaemon();
    addTearDown(daemon.dispose);
    final highlight = MobileFakeHighlighter();
    final doc = await MobileDoc.open(
      daemon,
      absolute,
      syntax: (_, _) async => highlight,
    );
    await Future.wait([doc.close(), doc.close()]);
    expect(daemon.calls.where((call) => call.$1 == 'doc.close'), hasLength(1));
    expect(highlight.disposals, 1);
  });

  testWidgets('review_only_never_sends_mutations', (tester) async {
    final daemon = diffDaemon(
      terms: {
        5: const TermInfo(
          id: 5,
          label: 'Session',
          agent: 'claude',
          cwd: '/workspace/Workspace',
        ),
      },
    );
    stubScmReads(daemon);
    replyStatus(daemon, () => status([entryView('src/code.rs', '.', 'M')]));
    final fleet = await testFleet(daemon);
    await tester.pumpWidget(
      testApp(
        ChangesScreen(
          fleet: fleet,
          machineId: 'host',
          root: '/workspace',
          origin: origin,
          syntax: (_, _) async => null,
        ),
      ),
    );
    await tester.pumpAndSettle();
    await tester.tap(find.text('src/code.rs'));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('View file'));
    await tester.pumpAndSettle();
    expect(find.text('Read only on your phone'), findsOneWidget);
    expect(find.byTooltip('Edit'), findsNothing);
    expect(find.text('Edit here'), findsNothing);
    await tester.tap(find.text('1'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextField), 'Review note');
    await tester.pump();
    await tester.tap(find.text('Send'));
    await tester.pumpAndSettle();
    expect(daemon.calls.where((call) => call.$1 == 'send'), hasLength(2));

    await tester.pageBack();
    await tester.pumpAndSettle();
    await tester.runAsync(() async {
      await tester.pageBack();
      await tester.pumpAndSettle();
      await Future<void>.delayed(Duration.zero);
    });
    await tester.pumpAndSettle();
    expect(daemon.calls.where((call) => call.$1 == 'doc.close'), hasLength(1));
    expect(
      daemon.calls.map((call) => call.$1),
      isNot(
        contains(
          anyOf(
            'doc.lease',
            'doc.change',
            'doc.save',
            'doc.revert',
            'fs.write',
          ),
        ),
      ),
    );
  });
}
