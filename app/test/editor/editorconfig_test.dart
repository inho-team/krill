import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/editorconfig.dart';

void main() {
  test('nearest_section_wins_and_root_stops', () async {
    final reads = <String>[];
    final files = {
      '/repo/sub/.editorconfig': '[*.{rs,dart}]\nindent_size = 2',
      '/repo/.editorconfig':
          'root = true\n[*]\nindent_style = tab\ntab_width = 8',
    };
    final config = await resolveEditorConfig('/repo/sub/main.rs', (path) async {
      reads.add(path);
      return files[path];
    });
    expect(config.indentSize, 2);
    expect(config.useTabs, isTrue);
    expect(reads, files.keys);
  });

  test('go_defaults_to_tabs', () async {
    final config = await resolveEditorConfig(
      '/repo/main.go',
      (_) async => null,
    );
    expect(config.useTabs, isTrue);
  });
}
