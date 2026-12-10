((function_declaration name: (identifier) @test.name) @site
 (#match? @test.name "^Test"))
((function_declaration name: (identifier) @main) @site
 (#eq? @main "main"))
