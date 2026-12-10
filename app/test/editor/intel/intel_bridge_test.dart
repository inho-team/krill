import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart';

void main() {
  test('bridge_error_string_maps_to_domain_and_code', () {
    final error = IntelBridgeError.parse('lsp:missing_base:/a.rs')!;
    expect(
      (error.domain, error.code, error.message),
      ('lsp', 'missing_base', '/a.rs'),
    );
  });

  test('edit_step_to_json_matches_plan1_wire', () {
    final steps = [
      const EditStep.text(
        path: '/a',
        base: Base.version(2),
        changes: [Change(text: 'x')],
      ),
      const EditStep.text(path: '/b', base: Base.hash('hash'), changes: []),
      const EditStep.create(path: '/b', overwrite: true, ignoreIfExists: false),
      const EditStep.rename(
        from: '/a',
        to: '/c',
        overwrite: false,
        ignoreIfExists: true,
      ),
      const EditStep.delete(
        path: '/c',
        recursive: false,
        ignoreIfNotExists: true,
      ),
    ];
    expect(steps.map(editStepToJson), [
      {
        'kind': 'text',
        'path': '/a',
        'base': {'version': 2},
        'changes': [
          {'range': null, 'text': 'x'},
        ],
      },
      {
        'kind': 'text',
        'path': '/b',
        'base': {'hash': 'hash'},
        'changes': [],
      },
      {
        'kind': 'create',
        'path': '/b',
        'overwrite': true,
        'ignore_if_exists': false,
      },
      {
        'kind': 'rename',
        'from': '/a',
        'to': '/c',
        'overwrite': false,
        'ignore_if_exists': true,
      },
      {
        'kind': 'delete',
        'path': '/c',
        'recursive': false,
        'ignore_if_not_exists': true,
      },
    ]);
  });
}
