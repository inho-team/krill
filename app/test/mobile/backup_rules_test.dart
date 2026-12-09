import 'dart:io';

import 'package:flutter_test/flutter_test.dart';

void main() {
  test('Android backup and device transfer exclude pairing keys', () {
    const root = 'android/app/src/main';
    final manifest = File('$root/AndroidManifest.xml').readAsStringSync();
    expect(manifest, contains('android:allowBackup="false"'));
    expect(manifest, contains('android:fullBackupContent="@xml/backup_rules"'));
    expect(
      manifest,
      contains('android:dataExtractionRules="@xml/data_extraction_rules"'),
    );

    const exclude = '<exclude domain="file" path="keys/" />';
    final legacy = File('$root/res/xml/backup_rules.xml').readAsStringSync();
    final modern = File('$root/res/xml/data_extraction_rules.xml')
        .readAsStringSync();
    expect(legacy, contains(exclude));
    for (final section in ['cloud-backup', 'device-transfer']) {
      expect(modern, matches(RegExp('<$section>\\s*$exclude\\s*</$section>')));
    }
  });
}
