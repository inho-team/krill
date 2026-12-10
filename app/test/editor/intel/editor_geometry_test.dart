import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/desktop/editor_view.dart';
import 'package:krill_app/editor/desktop/intel/editor_geometry.dart';
import 'package:krill_app/editor/document.dart';
import 'package:krill_app/editor/protocol.dart';
import 'package:krill_app/l10n/app_localizations.dart';
import 'package:krill_app/l10n/delegates.dart';
import 'package:material_ui/material_ui.dart';
import 'package:re_editor/re_editor.dart';

import '../document_test.dart' show FakeEditorRpc, path;

void main() {
  testWidgets('geometry_maps_display_lines_to_doc_lines_under_fold', (
    tester,
  ) async {
    final doc = EditorDocument(
      path: path,
      rpc: FakeEditorRpc()
        ..text = List.generate(9, (i) => 'line $i').join('\n'),
    );
    await tester.runAsync(doc.open);
    final key = GlobalKey<CodeEditorState>();
    await tester.pumpWidget(
      MaterialApp(
        localizationsDelegates: appLocalizationsDelegates,
        supportedLocales: AppLocalizations.supportedLocales,
        home: Scaffold(
          body: EditorView(doc: doc, editorKey: key),
        ),
      ),
    );
    doc.controller.collapseChunk(2, 6);
    await tester.pumpAndSettle();
    final geometry = ReEditorGeometry(key, doc);
    final rect = geometry.rangeRect(const DocRange(Pos(6, 0), Pos(6, 4)))!;
    expect(geometry.positionAt(rect.center)?.line, 6);
    expect(geometry.rangeRect(const DocRange(Pos(4, 0), Pos(4, 4))), isNull);
    expect(geometry.lineEndX(6), greaterThan(rect.left));
    await tester.pumpWidget(const SizedBox());
    await tester.runAsync(doc.close);
    doc.dispose();
  });
}
