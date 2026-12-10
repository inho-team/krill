import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/mobile/changes_screen.dart';
import 'package:krill_app/editor/mobile/code_view.dart';
import 'package:krill_app/editor/mobile/diff_screen.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/editor/syntax.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/theme/tokens.dart';
import 'package:material_ui/material_ui.dart';

import 'changes_screen_test.dart' show origin, testApp, testFleet;
import 'fake_editor_daemon.dart';

const entry = GitEntry(path: 'src/code.rs', index: '.', worktree: 'M');
const absolute = '/workspace/src/code.rs';
const patch = '@@ -1 +1 @@\n-before\n+after\n';

JsonObject documentReply({
  String text = 'after\n',
  bool dirty = false,
  Object? lease,
  bool readOnly = false,
  int version = 1,
}) => {
  'text': text,
  'version': version,
  'disk_hash': 'hash',
  'dirty': dirty,
  'lease': lease,
  'you': {'conn': '9', 'device': 'iPhone'},
  'read_only': readOnly,
};

class MobileFakeHighlighter implements SyntaxHighlighter {
  int disposals = 0;
  final edits = <List<Change>>[];
  final requests = <(int, int, int)>[];
  final pending = <int, Completer<SpansResult>>{};
  bool delay = false;
  final editVersions = <int>[];
  int version = 0;

  @override
  void dispose() => disposals++;
  @override
  void edit(List<Change> changes, int version) {
    edits.add(changes);
    editVersions.add(version);
    this.version = version;
  }

  @override
  Future<SpansResult> spans(int seq, int first, int last) {
    requests.add((seq, first, last));
    if (delay) return (pending[seq] = Completer<SpansResult>()).future;
    return Future.value(SpansResult(seq, version, const []));
  }
}

FakeEditorDaemon diffDaemon({
  String text = 'after\n',
  bool dirty = false,
  bool binary = false,
  bool truncated = false,
  Map<int, TermInfo> terms = const {},
}) {
  final daemon = FakeEditorDaemon(termsById: terms);
  daemon.replies['doc.open'] = (_) => documentReply(text: text, dirty: dirty);
  daemon.replies['fs.read'] = (_) => {'text': text};
  daemon.replies['git.diff'] = (_) => {
    'text': patch,
    'binary': binary,
    'truncated': truncated,
  };
  return daemon;
}

Future<void> mountDiff(
  WidgetTester tester,
  FakeEditorDaemon daemon, {
  SyntaxHighlighterFactory? syntax,
}) async {
  final fleet = await testFleet(daemon);
  await tester.pumpWidget(
    testApp(
      DiffScreen(
        fleet: fleet,
        machineId: 'host',
        root: '/workspace',
        entry: entry,
        origin: origin,
        syntax: syntax ?? (_, _) async => null,
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('added_and_removed_rows_have_sign_and_numbers', (tester) async {
    await mountDiff(tester, diffDaemon());
    expect(find.text('+'), findsOneWidget);
    expect(find.text('−'), findsOneWidget);
    expect(find.text('1'), findsNWidgets(2));
    expect(find.text('before', findRichText: true), findsOneWidget);
    expect(find.text('after', findRichText: true), findsOneWidget);
  });

  testWidgets('binary_and_truncated_states', (tester) async {
    await mountDiff(tester, diffDaemon(binary: true));
    expect(find.text('Binary files cannot be opened'), findsOneWidget);
    expect(find.byType(MobileCodeView), findsNothing);
    await tester.pumpWidget(const SizedBox());
    await mountDiff(tester, diffDaemon(truncated: true));
    expect(
      find.text('Only the beginning of this large diff is shown'),
      findsOneWidget,
    );
    expect(find.byType(MobileCodeView), findsOneWidget);
  });

  testWidgets('dirty_elsewhere_hides_diagnostics_and_shows_banner', (
    tester,
  ) async {
    final daemon = diffDaemon(dirty: true);
    await mountDiff(tester, daemon);
    daemon.emitLsp({
      'method': 'textDocument/publishDiagnostics',
      'params': {
        'uri': 'file://$absolute',
        'diagnostics': [
          {
            'range': {
              'start': {'line': 0, 'character': 0},
              'end': {'line': 0, 'character': 2},
            },
            'severity': 1,
            'message': 'dirty buffer diagnostic',
          },
        ],
      },
    });
    await tester.pumpAndSettle();
    expect(
      find.text('There are unsaved changes on another device'),
      findsOneWidget,
    );
    expect(find.byType(MobileCodeView), findsOneWidget);
    final text = tester.widget<RichText>(
      find.text('after', findRichText: true),
    );
    var hasUnderline = false;
    text.text.visitChildren((span) {
      hasUnderline |= span.style?.decoration == TextDecoration.underline;
      return true;
    });
    expect(hasUnderline, isFalse);
  });

  testWidgets('disk_event_refetches_diff_once_after_debounce', (tester) async {
    final daemon = diffDaemon();
    await mountDiff(tester, daemon);
    for (var i = 0; i < 3; i++) {
      daemon.emitDoc({
        'kind': 'disk',
        'path': absolute,
        'version': 1,
        'disk_hash': 'changed-$i',
      });
      await tester.pump(const Duration(milliseconds: 100));
    }
    expect(daemon.calls.where((call) => call.$1 == 'git.diff'), hasLength(1));
    await tester.pump(const Duration(milliseconds: 600));
    expect(daemon.calls.where((call) => call.$1 == 'git.diff'), hasLength(2));
  });

  testWidgets('close_sends_doc_close_and_disposes_highlighters', (
    tester,
  ) async {
    final daemon = diffDaemon();
    final highlighters = <MobileFakeHighlighter>[];
    await mountDiff(
      tester,
      daemon,
      syntax: (_, _) async {
        final highlighter = MobileFakeHighlighter();
        highlighters.add(highlighter);
        return highlighter;
      },
    );
    expect(highlighters, hasLength(2));
    await tester.runAsync(() async {
      await tester.pumpWidget(const SizedBox());
      await Future<void>.delayed(Duration.zero);
    });
    await tester.pumpAndSettle();
    expect(daemon.calls.where((call) => call.$1 == 'doc.close'), hasLength(1));
    expect(highlighters.map((item) => item.disposals), [1, 1]);
  });

  testWidgets('diff_colors_use_plan4_tokens', (tester) async {
    await mountDiff(tester, diffDaemon());
    final colors = tester
        .widgetList<ColoredBox>(find.byType(ColoredBox))
        .map((box) => box.color);
    expect(
      colors,
      containsAll([KrillEditorColors.diffAdded, KrillEditorColors.diffRemoved]),
    );
  });

  testWidgets('renamed_event_refetches_with_new_path', (tester) async {
    final daemon = diffDaemon();
    await mountDiff(tester, daemon);
    daemon.emitDoc({
      'kind': 'renamed',
      'path': absolute,
      'version': 1,
      'new_path': '/workspace/src/renamed.rs',
    });
    await tester.pumpAndSettle();
    expect(find.text('src/renamed.rs'), findsOneWidget);
    expect(
      daemon.calls.lastWhere((call) => call.$1 == 'git.diff').$2['file'],
      'src/renamed.rs',
    );
  });

  testWidgets('scroll_requests_spans_only_for_latest_seq', (tester) async {
    final daemon = diffDaemon(text: List.filled(140, 'after').join('\n'));
    daemon.replies['git.diff'] = (_) => {
      'text': '@@ -0,0 +1,140 @@\n${List.filled(140, '+after').join('\n')}',
      'truncated': true,
    };
    final highlighter = MobileFakeHighlighter()..delay = true;
    await mountDiff(tester, daemon, syntax: (_, _) async => highlighter);
    for (var i = 0; i < 2; i++) {
      await tester.drag(find.byType(CustomScrollView), const Offset(0, -500));
      await tester.pumpAndSettle();
    }
    expect(highlighter.pending.length, greaterThanOrEqualTo(3));
    final latest = highlighter.pending.keys.last;
    final (_, lastFirst, lastEnd) = highlighter.requests.last;
    highlighter.pending[latest]!.complete(
      SpansResult(latest, 0, [
        for (var line = lastFirst; line <= lastEnd; line++)
          LineSpans(line, const [SyntaxSpan(0, 5, 'keyword')]),
      ]),
    );
    for (final previous in highlighter.pending.keys.where(
      (seq) => seq != latest,
    )) {
      highlighter.pending[previous]!.complete(
        SpansResult(previous, 0, const []),
      );
    }
    await tester.pumpAndSettle();
    final spans = tester
        .widgetList<RichText>(find.text('after', findRichText: true))
        .expand((widget) {
          final visits = <InlineSpan>[];
          widget.text.visitChildren((span) {
            visits.add(span);
            return true;
          });
          return visits;
        });
    expect(
      spans.any(
        (span) => span.style?.color == KrillEditorColors.syntax['keyword'],
      ),
      isTrue,
    );
  });
}
