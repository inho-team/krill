import 'package:krill_app/editor/intel/intel_bridge.dart';

class FakeIntelBridge implements IntelBridge {
  SemanticLegend? legend;

  @override
  String? langOf({required String path}) =>
      path.endsWith('.rs') ? 'rust' : null;

  @override
  SemanticLegend? semanticLegend({
    required String capabilitiesJson,
    required String lang,
  }) => legend;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}
