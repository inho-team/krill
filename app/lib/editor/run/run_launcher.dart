import '../../model/layout_editor.dart';
import '../../model/protocol.dart';
import '../intel/intel_bridge.dart';

Future<int> launchRunTarget({
  required RunTarget target,
  required Space space,
  required JsonRpc call,
  required LayoutEditor layout,
  void Function(String id)? onActivate,
  void Function()? onConflict,
}) async {
  if (target.command.isEmpty) throw StateError('Run target has no command');
  final title = '▶ ${target.name}';
  final result = await call('run', {
    'argv': [
      '/bin/sh',
      '-c',
      '${target.command}; exec "\${SHELL:-/bin/sh}" -l',
    ],
    'cwd': target.cwd,
    'env': [],
    'label': title,
    'cols': 120,
    'rows': 32,
  });
  final term = result['id'] as int;
  final tab = newLayoutId();
  try {
    await layout.apply(addTab(space.id, term: term, id: tab, title: title));
    onActivate?.call(tab);
  } on LayoutConflict {
    onConflict?.call();
  }
  return term;
}
