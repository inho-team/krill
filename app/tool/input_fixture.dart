import 'dart:convert';
import 'dart:io';

import 'package:krill_app/main.dart';
import 'package:krill_app/src/rust/api/session.dart';
import 'package:krill_app/terminal/terminal_pane.dart';
import 'package:material_ui/material_ui.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final env = Platform.environment;
  final home = env['KRILL_HOME'];
  if (home == null || !File('$home/.krill-input-check').existsSync()) {
    throw StateError('Launch this fixture through tool/input_check.sh');
  }
  await initializeBridge();
  final session = await connect(appDir: home, machineId: 'local');
  final inputPath = env['KRILL_INPUT_CHECK_LOG'];
  runApp(
    KrillApp(
      home: TerminalPane(
        session: session,
        termId: int.parse(env['KRILL_INPUT_TERM']!),
        autofocus: true,
        onInput: inputPath == null
            ? null
            : (text) {
                File(inputPath).writeAsStringSync(
                  '${jsonEncode(text)}\n',
                  mode: FileMode.append,
                );
              },
      ),
    ),
  );
}
