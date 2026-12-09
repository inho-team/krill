Pod::Spec.new do |spec|
  spec.name = 'rust_lib_krill'
  spec.version = '0.0.1'
  spec.summary = 'Rust bridge for the Krill app'
  spec.homepage = 'https://github.com/inho-team/krill'
  spec.license = { :type => 'Apache-2.0' }
  spec.author = 'Krill'
  spec.source = { :path => '.' }
  spec.source_files = 'Classes/**/*'
  spec.dependency 'Flutter'
  spec.platform = :ios, '15.0'
  spec.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'OTHER_LDFLAGS' => '-force_load ${BUILT_PRODUCTS_DIR}/libkrill_bridge.a',
  }
  spec.script_phase = {
    :name => 'Build Krill Rust bridge',
    :script => 'sh "$PODS_TARGET_SRCROOT/../cargokit/build_pod.sh" ../../../crates/krill-bridge krill_bridge',
    :execution_position => :before_compile,
    :input_files => ['${BUILT_PRODUCTS_DIR}/cargokit_phony'],
    :output_files => ['${BUILT_PRODUCTS_DIR}/libkrill_bridge.a'],
  }
end
