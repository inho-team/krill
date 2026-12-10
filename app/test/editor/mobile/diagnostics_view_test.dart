import 'dart:io';

import 'package:flutter_rust_bridge/flutter_rust_bridge_for_generated.dart'
    show ExternalLibrary;
import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/model/protocol.dart';
import 'package:krill_app/src/rust/frb_generated.dart';
import 'package:krill_app/theme/tokens.dart';
import 'package:material_ui/material_ui.dart';

import 'diff_screen_test.dart' show absolute, diffDaemon, mountDiff;
import 'fake_editor_daemon.dart';
import 'file_screen_test.dart' show mountFile;

JsonObject _diagnostic(
  int line,
  int start,
  int end,
  int severity,
  String message,
) => {
  'range': {
    'start': {'line': line, 'character': start},
    'end': {'line': line, 'character': end},
  },
  'message': message,
  'severity': severity,
  'source': 'lint',
};

Future<void> _publish(
  WidgetTester tester,
  FakeEditorDaemon daemon,
  List<JsonObject> problems,
) async {
  daemon.emitLsp({
    'method': 'textDocument/publishDiagnostics',
    'params': {'uri': 'file://$absolute', 'diagnostics': problems},
  });
  await tester.pumpAndSettle();
}

List<TextSpan> _styled(WidgetTester tester, String text) {
  final found = <TextSpan>[];
  for (final widget in tester.widgetList<RichText>(
    find.text(text, findRichText: true),
  )) {
    widget.text.visitChildren((span) {
      if (span is TextSpan &&
          span.style?.decoration == TextDecoration.underline) {
        found.add(span);
      }
      return true;
    });
  }
  return found;
}

void main() {
  final dylib = Platform.environment['KRILL_BRIDGE_DYLIB'];
  final available =
      Platform.isMacOS && dylib != null && File(dylib).existsSync();

  group(
    'native mobile diagnostics',
    skip: available ? false : 'Set KRILL_BRIDGE_DYLIB to the macOS Rust bridge',
    () {
      setUpAll(
        () async => RustLib.init(externalLibrary: ExternalLibrary.open(dylib!)),
      );
      tearDownAll(RustLib.dispose);

      testWidgets('chip_counts_and_hidden_when_zero', (tester) async {
        final daemon = diffDaemon();
        await mountFile(tester, daemon);
        expect(find.textContaining("Errors "), findsNothing);
        await _publish(tester, daemon, [
          _diagnostic(0, 0, 1, 1, 'Error'),
          _diagnostic(0, 1, 2, 2, 'Warning'),
        ]);
        expect(find.text('Errors 1 · Warnings 1'), findsOneWidget);
        await _publish(tester, daemon, []);
        expect(find.textContaining("Errors "), findsNothing);
      });

      testWidgets('sheet_row_scrolls_to_line_and_returns_focus_to_chip', (
        tester,
      ) async {
        final daemon = diffDaemon(
          text: List.generate(100, (i) => 'Line ${i + 1}').join('\n'),
        );
        await mountFile(tester, daemon);
        await _publish(tester, daemon, [
          _diagnostic(79, 0, 2, 1, 'At line 80'),
        ]);
        expect(find.text('Line 80', findRichText: true), findsNothing);
        await tester.tap(find.text('Errors 1 · Warnings 0'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('At line 80'));
        await tester.pumpAndSettle();
        expect(find.text('Line 80', findRichText: true), findsOneWidget);
        final button = tester.widget<TextButton>(
          find.widgetWithText(TextButton, 'Errors 1 · Warnings 0'),
        );
        expect(button.focusNode!.hasPrimaryFocus, isTrue);
      });

      testWidgets('underline_colors_by_severity', (tester) async {
        final daemon = diffDaemon(text: 'abcdef');
        await mountFile(tester, daemon);
        await _publish(tester, daemon, [
          _diagnostic(0, 0, 1, 1, 'Error'),
          _diagnostic(0, 1, 2, 2, 'Warning'),
          _diagnostic(0, 2, 3, 3, 'Info'),
          _diagnostic(0, 3, 4, 4, 'Hint'),
        ]);
        expect(
          _styled(tester, 'abcdef').map((span) => span.style?.decorationColor),
          [
            KrillColors.feedbackError,
            KrillColors.feedbackWarning,
            KrillColors.textMuted,
            KrillColors.textMuted,
          ],
        );
      });

      testWidgets('diff_underlines_only_on_new_side_rows', (tester) async {
        final daemon = diffDaemon();
        await mountDiff(tester, daemon);
        await _publish(tester, daemon, [_diagnostic(0, 0, 2, 1, 'New side')]);
        expect(_styled(tester, 'before'), isEmpty);
        expect(_styled(tester, 'after').single.text, 'af');

        await tester.pumpWidget(const SizedBox());
        await tester.pumpAndSettle();
        final dirty = diffDaemon(dirty: true);
        await mountDiff(tester, dirty);
        await _publish(tester, dirty, [
          _diagnostic(0, 0, 2, 1, 'Dirty buffer'),
        ]);
        expect(
          find.text('There are unsaved changes on another device'),
          findsOneWidget,
        );
        expect(find.textContaining("Errors "), findsNothing);
        expect(_styled(tester, 'after'), isEmpty);
      });

      testWidgets('diagnostic_range_clamps_surrogates_and_line_end', (
        tester,
      ) async {
        final daemon = diffDaemon(text: '한😀글');
        await mountFile(tester, daemon);
        await _publish(tester, daemon, [_diagnostic(0, 2, 50, 1, 'Range')]);
        final span = _styled(tester, '한😀글').single;
        expect(span.text, '😀글');
        expect(span.text!.codeUnits.length, 3);
      });
    },
  );
}
