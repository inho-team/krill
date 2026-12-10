import 'package:flutter_test/flutter_test.dart';
import 'package:krill_app/editor/intel/intel_bridge.dart';
import 'package:krill_app/editor/lsp/capabilities.dart';
import 'package:krill_app/editor/lsp/lsp_client.dart';

import '../fakes.dart';

void main() {
  test('capabilities_bool_or_options_both_supported', () {
    final caps = ServerCapabilities.parse('''{
      "hoverProvider":true,"definitionProvider":{},"renameProvider":false,
      "semanticTokensProvider":{"full":true}
    }''');
    expect(caps.supports(LspFeature.hover), isTrue);
    expect(caps.supports(LspFeature.definition), isTrue);
    expect(caps.supports(LspFeature.rename), isFalse);
    expect(caps.supports(LspFeature.semanticTokensFull), isTrue);
    expect(caps.supports(LspFeature.semanticTokensDelta), isFalse);
  });

  test('capabilities_read_triggers_and_resolve_flags', () {
    final caps = ServerCapabilities.parse('''{
      "completionProvider":{"triggerCharacters":["."],"resolveProvider":true},
      "signatureHelpProvider":{"triggerCharacters":["("],"retriggerCharacters":[","]},
      "renameProvider":{"prepareProvider":true},
      "codeActionProvider":{"resolveProvider":true},
      "semanticTokensProvider":{"full":{"delta":true}}
    }''');
    expect(caps.completionTriggers, ['.']);
    expect(caps.signatureTriggers, ['(']);
    expect(caps.signatureRetriggers, [',']);
    for (final feature in [
      LspFeature.completionResolve,
      LspFeature.codeActionResolve,
      LspFeature.prepareRename,
      LspFeature.semanticTokensDelta,
    ]) {
      expect(caps.supports(feature), isTrue);
    }
  });

  test(
    'registry_uses_legend_from_bridge_and_shares_typescript_with_javascript',
    () {
      const legend = SemanticLegend(
        tokenTypes: ['function'],
        tokenModifiers: [],
        lang: 'typescript',
      );
      final registry = CapabilityRegistry();
      addTearDown(registry.dispose);
      registry.updateFrom([
        LspServerStatus(
          lang: 'typescript',
          root: '/p',
          server: 'vtsls',
          pid: null,
          footprintBytes: 0,
          state: LspServerState.running,
          lastUsed: DateTime(2026),
          capabilitiesJson: '{"hoverProvider":true}',
        ),
      ], FakeIntelBridge()..legend = legend);
      expect(registry.of('typescript'), same(registry.of('javascript')));
      expect(registry.legendOf('javascript'), same(legend));
      registry.markUnsupported('javascript', LspFeature.hover);
      expect(registry.supports('typescript', LspFeature.hover), isFalse);
    },
  );

  test('unknown_caps_default_supported_except_semantic_and_pull', () {
    final registry = CapabilityRegistry();
    addTearDown(registry.dispose);
    for (final feature in LspFeature.values) {
      expect(
        registry.supports('rust', feature),
        !{
          LspFeature.semanticTokensFull,
          LspFeature.semanticTokensDelta,
          LspFeature.pullDiagnostics,
        }.contains(feature),
        reason: feature.name,
      );
    }
  });
}
