import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/lsp_status_bar.dart';
import 'package:krill_app/editor/diagnostics.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';
import 'package:krill_app/editor/lsp/lsp_status_model.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:material_ui/material_ui.dart';

import '../fakes.dart';

void main() {
  late CapabilityRegistry caps;
  late LspStatusModel status;
  setUp(() {
    caps = CapabilityRegistry();
    final client = LspClient(
      newKey: nextEditKey,
      call: (_, _) async => {'servers': []},
    );
    status = LspStatusModel(
      client: client,
      caps: caps,
      bridge: FakeIntelBridge(),
    );
  });
  tearDown(() {
    status.dispose();
    caps.dispose();
  });

  Future<void> pump(WidgetTester tester, Widget content) => tester.pumpWidget(
    MaterialApp(
      localizationsDelegates: appLocalizationsDelegates,
      supportedLocales: AppLocalizations.supportedLocales,
      home: Scaffold(body: content),
    ),
  );

  testWidgets('server_name_from_status_and_memory_in_mb_javascript_alias', (
    tester,
  ) async {
    final doc = FakeIntelDocument()
      ..lang = 'javascript'
      ..path = '/p/a.js';
    status.servers = [
      LspServerStatus(
        lang: 'typescript',
        root: '/p',
        server: 'vtsls',
        pid: 8,
        footprintBytes: 412000000,
        state: LspServerState.running,
        lastUsed: DateTime(2026),
      ),
    ];
    final diagnostics = EditorDiagnostics(FakeDiagnosticsBackend());
    final cursor = ValueNotifier(0);
    var open = 0;
    await pump(
      tester,
      LspStatusBar(
        status: status,
        diagnostics: diagnostics,
        doc: doc,
        cursor: cursor,
        onProblems: () => open++,
        inlayEnabled: true,
        onToggleInlays: () {},
      ),
    );
    expect(find.text('vtsls · 412 MB · Running'), findsOneWidget);
    await tester.tap(
      find.byWidgetPredicate(
        (widget) => widget is Tooltip && widget.message == 'Problems',
      ),
    );
    expect(open, 1);
    await tester.pumpWidget(const SizedBox());
    cursor.dispose();
    diagnostics.dispose();
  });

  test('five_states_localized', () {
    final l10n = lookupAppLocalizations(const Locale('en'));
    expect(
      LspServerState.values.map((state) => localizedServerState(l10n, state)),
      [
        'Starting',
        'Running',
        'Restarting',
        'Stopped after repeated failures',
        'Stopping',
      ],
    );
  });

  testWidgets('not_installed_shows_banner_with_install_command_and_copy', (
    tester,
  ) async {
    status.notInstalled['rust'] = 'rustup component add rust-analyzer';
    await pump(
      tester,
      LspInstallBanner(
        status: status,
        lang: 'rust',
        dismissed: const {},
        onDismiss: () {},
      ),
    );
    expect(find.text('rustup component add rust-analyzer'), findsOneWidget);
    expect(find.text('Copy'), findsOneWidget);
    await pump(
      tester,
      LspInstallBanner(
        status: status,
        lang: 'rust',
        dismissed: const {'rust'},
        onDismiss: () {},
      ),
    );
    expect(find.text('Copy'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });

  testWidgets('not_installed_without_command_shows_text_only', (tester) async {
    status.notInstalled['rust'] = null;
    await pump(
      tester,
      LspInstallBanner(
        status: status,
        lang: 'rust',
        dismissed: const {},
        onDismiss: () {},
      ),
    );
    expect(find.byIcon(Icons.warning_amber), findsOneWidget);
    expect(find.text('Copy'), findsNothing);
    await tester.pumpWidget(const SizedBox());
  });
}
