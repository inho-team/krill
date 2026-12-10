(method_declaration name: (identifier) @test.name) @site
((method_declaration name: (identifier) @main) @site
 (#eq? @main "Main"))
(compilation_unit (global_statement) @main)
