import 'package:flutter/widgets.dart';

import 'editor_tabs.dart';

class EditorTabsScope extends InheritedWidget {
  const EditorTabsScope({
    super.key,
    required this.tabs,
    required this.spaceId,
    required super.child,
  });
  final EditorTabs tabs;
  final String? spaceId;

  static EditorTabsScope? maybeOf(BuildContext context) =>
      context.getInheritedWidgetOfExactType<EditorTabsScope>();

  @override
  bool updateShouldNotify(EditorTabsScope oldWidget) =>
      tabs != oldWidget.tabs || spaceId != oldWidget.spaceId;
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
