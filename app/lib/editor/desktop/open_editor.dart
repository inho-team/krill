import 'package:flutter/widgets.dart';

import 'editor_tabs.dart';
import 'intel/desktop_intel_session.dart';

class EditorTabsScope extends InheritedWidget {
  const EditorTabsScope({
    super.key,
    required this.tabs,
    required this.spaceId,
    this.intelligence,
    required super.child,
  });
  final EditorTabs tabs;
  final String? spaceId;
  final DesktopIntelSession? intelligence;

  static EditorTabsScope? maybeOf(BuildContext context) =>
      context.getInheritedWidgetOfExactType<EditorTabsScope>();

  static DesktopIntelSession? watchIntelligence(BuildContext context) => context
      .dependOnInheritedWidgetOfExactType<EditorTabsScope>()
      ?.intelligence;

  @override
  bool updateShouldNotify(EditorTabsScope oldWidget) =>
      tabs != oldWidget.tabs ||
      spaceId != oldWidget.spaceId ||
      intelligence != oldWidget.intelligence;
}

Future<void> openEditor(
  BuildContext context,
  String path, {
  int? line,
  int? character,
}) async {
  final scope = EditorTabsScope.maybeOf(context);
  if (scope?.spaceId case final space?) {
    await scope!.tabs.open(
      space,
      FileTab(path),
      line: line,
      character: character,
    );
  }
}
