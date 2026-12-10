import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/intel/edit_preview.dart';
import 'package:krill_app/editor/intel/edit_applier.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart' as fx;
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:krill_app/theme/tokens.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  testWidgets('closing_preview_owner_during_unmount_dismisses_route', (
    tester,
  ) async {
    final cancellation = EditCancellation();
    final visible = ValueNotifier(true);
    final result = Completer<Set<int>?>();
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: ValueListenableBuilder(
            valueListenable: visible,
            builder: (_, show, _) => show
                ? _PreviewOwner(cancellation: cancellation, result: result)
                : const SizedBox(),
          ),
        ),
      ),
    );
    await tester.tap(find.text('Preview'));
    await tester.pumpAndSettle();
    expect(find.byType(EditPreview), findsOneWidget);
    visible.value = false;
    await tester.pumpAndSettle();
    expect(tester.takeException(), isNull);
    expect(find.byType(EditPreview), findsNothing);
    expect(await result.future, isNull);
    visible.dispose();
    cancellation.dispose();
  });

  testWidgets(
    'preview_shows_atomic_operations_disabled_on_forbidden_and_diff_colors',
    (tester) async {
      const a = fx.Position(line: 0, character: 0);
      const b = fx.Position(line: 0, character: 3);
      await tester.pumpWidget(
        const MaterialApp(
          localizationsDelegates: appLocalizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Scaffold(
            body: EditPreview(
              request: EditPreviewRequest(
                steps: [
                  fx.EditStep.text(
                    path: '/p/a',
                    base: fx.Base.hash('h'),
                    changes: [
                      fx.Change(
                        range: fx.Range(start: a, end: b),
                        text: 'new',
                      ),
                    ],
                  ),
                  fx.EditStep.create(
                    path: '/p/b',
                    overwrite: false,
                    ignoreIfExists: false,
                  ),
                  fx.EditStep.rename(
                    from: '/p/b',
                    to: '/p/c',
                    overwrite: false,
                    ignoreIfExists: false,
                  ),
                ],
                before: {'/p/a': 'old'},
                blocked: [(path: '/outside', reason: 'fs_forbidden')],
              ),
            ),
          ),
        ),
      );
      expect(find.text('Create file'), findsOneWidget);
      expect(find.text('Rename'), findsOneWidget);
      expect(find.byType(Checkbox), findsOneWidget);
      expect(
        tester
            .widget<FilledButton>(find.widgetWithText(FilledButton, 'Apply'))
            .onPressed,
        isNull,
      );
      final colors = tester
          .widgetList<ColoredBox>(find.byType(ColoredBox))
          .map((box) => box.color);
      expect(
        colors,
        containsAll([
          KrillEditorColors.diffAdded,
          KrillEditorColors.diffRemoved,
        ]),
      );
    },
  );
}

class _PreviewOwner extends StatefulWidget {
  const _PreviewOwner({required this.cancellation, required this.result});
  final EditCancellation cancellation;
  final Completer<Set<int>?> result;

  @override
  State<_PreviewOwner> createState() => _PreviewOwnerState();
}

class _PreviewOwnerState extends State<_PreviewOwner> {
  @override
  Widget build(BuildContext context) => TextButton(
    onPressed: () async {
      final result = widget.result;
      result.complete(
        await showEditPreview(
          context,
          EditPreviewRequest(
            steps: const [],
            before: const {},
            cancellation: widget.cancellation,
          ),
        ),
      );
    },
    child: const Text('Preview'),
  );

  @override
  void dispose() {
    widget.cancellation.cancel();
    super.dispose();
  }
}
