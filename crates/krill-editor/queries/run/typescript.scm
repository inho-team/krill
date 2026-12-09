; TS and TSX share test invocation syntax.
((call_expression function: (identifier) @_fn
  arguments: (arguments . [(string) (template_string)] @test.name)) @site
 (#any-of? @_fn "test" "it"))
