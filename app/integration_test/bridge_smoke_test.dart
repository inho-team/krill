import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';
import 'package:krill_app/main.dart';
import 'package:krill_app/src/rust/api/machines.dart';
import 'package:path_provider/path_provider.dart';

void main() {
  IntegrationTestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('loads the Rust bridge and locks the app machine registry', (
    tester,
  ) async {
    await initializeBridge();
    final support = await getApplicationSupportDirectory();
    await support.create(recursive: true);
    final directory = await support.createTemp('bridge-smoke-');
    addTearDown(() => directory.delete(recursive: true));

    await removeMachine(appDir: directory.path, id: '0' * 64);
    final registered = await machines(appDir: directory.path);
    expect(
      registered.where((machine) => machine.kind == MachineKind.remote),
      isEmpty,
    );
  });
}
