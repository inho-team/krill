((function_definition name: (identifier) @test.name) @site
 (#match? @test.name "^test"))
((module
 (if_statement condition: (comparison_operator
   . (identifier) @_name "==" (string) @_value .)) @main)
 (#eq? @_name "__name__")
 (#any-of? @_value "\"__main__\"" "'__main__'"))
