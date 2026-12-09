((call_expression function: (identifier) @_fn
  arguments: (arguments . (string_literal) @test.name)) @site
 (#any-of? @_fn "test" "testWidgets"))
((source_file (function_declaration
  signature: (function_signature name: (identifier) @main)) @site)
 (#eq? @main "main"))
