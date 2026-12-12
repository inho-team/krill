//! Run target detection and command construction tests.

use krill_editor::lang::Grammar;
use krill_editor::run::detect;

type Target<'a> = (u32, &'a str, &'a str, &'a [&'a str], Option<&'a str>);

#[expect(
    clippy::unwrap_used,
    reason = "Each test fixture must parse successfully"
)]
fn targets(grammar: Grammar, source: &str, expected: &[Target<'_>]) {
    let actual = detect(grammar, source).unwrap();
    assert_eq!(actual.len(), expected.len(), "{grammar:?}: {actual:?}");
    for (target, &(line, kind, name, scopes, package)) in actual.iter().zip(expected) {
        assert_eq!(
            (target.line, target.kind.as_str(), target.name.as_str()),
            (line, kind, name)
        );
        assert_eq!(target.scopes, scopes);
        assert_eq!(target.package.as_deref(), package);
    }
}

#[test]
fn rust_tests_and_main() {
    targets(
        Grammar::Rust,
        "fn main() {}\n#[cfg(test)]\nmod tests {\n    #[test]\n    fn adds() {}\n    #[tokio::test]\n    async fn waits() {}\n    fn helper() {}\n}\n",
        &[
            (0, "main", "main", &[], None),
            (4, "test", "adds", &["tests"], None),
            (6, "test", "waits", &["tests"], None),
        ],
    );
}

#[test]
fn go_requires_testing_t() {
    targets(
        Grammar::Go,
        "package main\nfunc TestAdd(t *testing.T) {}\nfunc Testable(t *testing.T) {}\nfunc TestHelper(x int) {}\nfunc TestPair(x, y *testing.T) {}\nfunc main() {}\n",
        &[
            (1, "test", "TestAdd", &[], None),
            (5, "main", "main", &[], None),
        ],
    );
    targets(Grammar::Go, "package tool\nfunc main() {}\n", &[]);
}

#[test]
fn python_test_functions_and_classes() {
    targets(
        Grammar::Python,
        "def test_a(): pass\nclass TestB:\n    @parametrize\n    def test_c(self): pass\nclass Helper:\n    def test_d(self): pass\nif __name__ == '__main__':\n    print('ok')\n",
        &[
            (0, "test", "test_a", &[], None),
            (3, "test", "test_c", &["TestB"], None),
            (6, "main", "__main__", &[], None),
        ],
    );
}

#[test]
fn dart_groups_and_main() {
    targets(
        Grammar::Dart,
        "void main() {\n  group('g', () {\n    test('t 1', () {});\n  });\n  testWidgets('w', (tester) {});\n  test('interpolated $name', () {});\n}\n",
        &[
            (2, "test", "t 1", &["g"], None),
            (4, "test", "w", &[], None),
        ],
    );
    targets(
        Grammar::Dart,
        "void main() {}\n",
        &[(0, "main", "main", &[], None)],
    );
}

#[test]
fn ts_describe_it_test() {
    targets(
        Grammar::TypeScript,
        "describe('outer', () => {\n  describe('inner', () => {\n    it('adds', () => {});\n    test(\u{60}plain template\u{60}, () => {});\n    test(\u{60}dynamic ${value}\u{60}, () => {});\n  });\n});\n",
        &[
            (2, "test", "adds", &["outer", "inner"], None),
            (3, "test", "plain template", &["outer", "inner"], None),
        ],
    );
}

#[test]
fn javascript_same_rules() {
    targets(
        Grammar::JavaScript,
        "describe('g', () => test('adds', () => {}));\nit(\"it's ok\", () => {});\n",
        &[
            (0, "test", "adds", &["g"], None),
            (1, "test", "it's ok", &[], None),
        ],
    );
}

#[test]
fn java_annotations_nested_and_main() {
    targets(
        Grammar::Java,
        "package a.b;\nclass CalcTest {\n  @Test void adds() {}\n  class Inner {\n    @org.junit.jupiter.params.ParameterizedTest void deep() {}\n  }\n  public static void main(String[] args) {}\n  static int main(String[] args) { return 0; }\n}\n",
        &[
            (2, "test", "adds", &["CalcTest"], Some("a.b")),
            (4, "test", "deep", &["CalcTest", "Inner"], Some("a.b")),
            (6, "main", "main", &["CalcTest"], Some("a.b")),
        ],
    );
}

#[test]
fn kotlin_test_and_main() {
    targets(
        Grammar::Kotlin,
        "package a.b\nclass CalcTest {\n  @Test fun adds() {}\n  fun main() {}\n}\nfun main() {}\n",
        &[
            (2, "test", "adds", &["CalcTest"], Some("a.b")),
            (5, "main", "main", &[], Some("a.b")),
        ],
    );
}

#[test]
fn csharp_attributes_and_namespaces() {
    targets(
        Grammar::CSharp,
        "namespace A.B {\nclass Outer {\n  class Inner {\n    [Theory] public void M() {}\n  }\n  static void Main() {}\n}\n}\n",
        &[
            (3, "test", "M", &["Outer", "Inner"], Some("A.B")),
            (5, "main", "Main", &["Outer"], Some("A.B")),
        ],
    );
    targets(
        Grammar::CSharp,
        "namespace A.B;\nclass CalcTests {\n  [Fact] public void Adds() {}\n}\n",
        &[(2, "test", "Adds", &["CalcTests"], Some("A.B"))],
    );
    targets(
        Grammar::CSharp,
        "using System;\nConsole.WriteLine(42);\nConsole.WriteLine(43);\n",
        &[(1, "main", "Program", &[], None)],
    );
}

#[test]
fn c_main_only() {
    targets(
        Grammar::C,
        "int main(void);\nint helper(void) { return 1; }\nint main(void) { return 0; }\n",
        &[(2, "main", "main", &[], None)],
    );
}

#[test]
fn syntax_errors_still_find_targets() {
    targets(
        Grammar::Rust,
        "#[test]\nfn adds() {}\nfn unfinished() {\n",
        &[(1, "test", "adds", &[], None)],
    );
}

#[test]
fn oversized_text_has_no_targets() {
    targets(
        Grammar::Rust,
        &format!("{}fn main() {{}}", "\n".repeat(50_000)),
        &[],
    );
    targets(
        Grammar::Rust,
        &format!("fn main() {{}}{}", " ".repeat(5 * 1024 * 1024)),
        &[],
    );
}

use krill_editor::run::{RunTemplate, run_targets};

fn commands(lang: &str, path: &str, cwd: &str, text: &str) -> Vec<String> {
    run_targets(lang, path, "/r", cwd, text, &[])
        .into_iter()
        .map(|target| target.command)
        .collect()
}

#[test]
fn rust_commands_use_module_path_and_crate_cwd() {
    let test = "mod tests { #[test] fn adds() {} }";
    assert_eq!(
        commands("rust", "/r/crates/k/src/net/tcp.rs", "/r/crates/k", test),
        ["cargo test net::tcp::tests::adds -- --exact"]
    );
    assert_eq!(
        commands("rust", "/r/crates/k/src/lib.rs", "/r/crates/k", test),
        ["cargo test tests::adds -- --exact"]
    );
    assert_eq!(
        commands(
            "rust",
            "/r/crates/k/src/main.rs",
            "/r/crates/k",
            "fn main() {}"
        ),
        ["cargo run"]
    );
    assert_eq!(
        commands(
            "rust",
            "/r/crates/k/src/bin/tool.rs",
            "/r/crates/k",
            "fn main() {}"
        ),
        ["cargo run --bin tool"]
    );
    assert_eq!(
        commands(
            "rust",
            "/r/crates/k/tests/api.rs",
            "/r/crates/k",
            "#[test] fn smoke() {}"
        ),
        ["cargo test --test api smoke -- --exact"]
    );
}

const GO_TEST: &str = "package calc\nfunc TestAdd(t *testing.T) {}\n";

#[test]
fn rust_nested_tests_directory_is_a_module() {
    let source = "#[test] fn adds() {}";
    assert_eq!(
        commands(
            "rust",
            "/r/crates/k/src/net/tests/foo.rs",
            "/r/crates/k",
            source
        ),
        ["cargo test net::tests::foo::adds -- --exact"]
    );
    assert_eq!(
        commands("rust", r"C:\r\k\src\net\tests\foo.rs", "C:/r/k", source),
        ["cargo test net::tests::foo::adds -- --exact"]
    );
}

#[test]
fn go_command_runs_package_dir_from_module_root() {
    assert_eq!(
        commands("go", "/r/pkg/calc/calc_test.go", "/r", GO_TEST),
        ["go test -run '^TestAdd$' ./pkg/calc"]
    );
    assert_eq!(
        commands(
            "go",
            "/r/cmd/app/main.go",
            "/r",
            "package main\nfunc main() {}\n"
        ),
        ["go run ./cmd/app"]
    );
    assert_eq!(
        commands("go", "/r/x_test.go", "/r", GO_TEST),
        ["go test -run '^TestAdd$' ."]
    );
}

#[test]
fn cwd_is_passed_through_and_empty_falls_back_to_root() {
    let source = "def test_a(): pass";
    let explicit = run_targets("python", "/r/a/b.py", "/r", "/r/a", source, &[]);
    assert_eq!(
        (explicit[0].cwd.as_str(), explicit[0].command.as_str()),
        ("/r/a", "pytest b.py::test_a")
    );
    let fallback = run_targets("python", "/r/a/b.py", "/r", "", source, &[]);
    assert_eq!(
        (fallback[0].cwd.as_str(), fallback[0].command.as_str()),
        ("/r", "pytest a/b.py::test_a")
    );
    let windows = run_targets("go", r"C:\r\a\b_test.go", r"C:\r", r"C:\r\a", GO_TEST, &[]);
    assert_eq!(
        (windows[0].cwd.as_str(), windows[0].command.as_str()),
        (r"C:\r\a", "go test -run '^TestAdd$' .")
    );
}

#[test]
fn python_pytest_node_id() {
    assert_eq!(
        commands(
            "python",
            "/r/py/tests/test_calc.py",
            "/r/py",
            "class TestCalc:\n  def test_adds(self): pass\nif __name__ == '__main__': pass\n"
        ),
        [
            "pytest tests/test_calc.py::TestCalc::test_adds",
            "python3 tests/test_calc.py"
        ]
    );
}

#[test]
fn pytest_node_id_keeps_nested_classes() {
    assert_eq!(
        commands(
            "python",
            "/r/test_calc.py",
            "/r",
            "class TestOuter:\n  class TestInner:\n    def test_x(self): pass\n"
        ),
        ["pytest test_calc.py::TestOuter::TestInner::test_x"]
    );
}

#[test]
fn dart_plain_name_joins_groups() {
    assert_eq!(
        commands(
            "dart",
            "/r/test/calc_test.dart",
            "/r",
            "void main() { group('g', () { test('t 1', () {}); }); }"
        ),
        ["dart test test/calc_test.dart --plain-name 'g t 1'"]
    );
}

#[test]
fn js_runner_from_imports() {
    let source = "describe('math', () => it('adds', () => {}));";
    let vitest = format!("import {{ it }} from \"vitest\";\n{source}");
    assert_eq!(
        commands("typescript", "/r/web/src/a.test.ts", "/r/web", &vitest),
        ["npx vitest run src/a.test.ts -t 'math adds'"]
    );
    assert_eq!(
        commands("typescript", "/r/web/src/a.test.ts", "/r/web", source),
        ["npx jest src/a.test.ts -t 'math adds'"]
    );
}

#[test]
fn jvm_and_dotnet_qualified_names() {
    assert_eq!(
        commands(
            "java",
            "/r/T.java",
            "/r",
            "package a.b; class CalcTest { @Test void adds() {} class Inner { @Test void deep() {} } }"
        ),
        [
            "./gradlew test --tests a.b.CalcTest.adds",
            "./gradlew test --tests 'a.b.CalcTest$Inner.deep'"
        ]
    );
    assert_eq!(
        commands(
            "csharp",
            "/r/T.cs",
            "/r",
            "namespace A.B; class CalcTests { [Fact] void Adds() {} } class Outer { class Inner { [Fact] void M() {} } }"
        ),
        [
            "dotnet test --filter FullyQualifiedName=A.B.CalcTests.Adds",
            "dotnet test --filter FullyQualifiedName=A.B.Outer+Inner.M"
        ]
    );
}

#[test]
fn user_template_overrides_default() {
    let go = RunTemplate {
        lang: "go".into(),
        test: Some("gotestsum -- -run {name} {dir}".into()),
        main: None,
    };
    assert_eq!(
        run_targets("go", "/r/pkg/calc_test.go", "/r", "/r", GO_TEST, &[go])[0].command,
        "gotestsum -- -run TestAdd ./pkg"
    );
    let c = RunTemplate {
        lang: "c".into(),
        test: None,
        main: Some("make run".into()),
    };
    let main = "int main(void) { return 0; }";
    assert_eq!(
        run_targets("c", "/r/m.c", "/r", "/r", main, std::slice::from_ref(&c))[0].command,
        "make run"
    );
    assert_eq!(commands("c", "/r/m.c", "/r", main), [""]);
    assert_eq!(
        run_targets("go", "/r/calc_test.go", "/r", "/r", GO_TEST, &[c])[0].command,
        "go test -run '^TestAdd$' ."
    );
    let rust = RunTemplate {
        lang: "rust".into(),
        test: Some(String::new()),
        main: None,
    };
    assert_eq!(
        run_targets(
            "rust",
            "/r/src/lib.rs",
            "/r",
            "/r",
            "#[test] fn smoke() {}",
            &[rust]
        )[0]
        .command,
        ""
    );
}

#[test]
fn names_with_quotes_are_shell_quoted() {
    assert_eq!(
        commands(
            "javascript",
            "/r/a.js",
            "/r",
            "it(\"it's ok\", () => {}); test('adds (1+1)', () => {});"
        ),
        [
            r"npx jest a.js -t 'it'\''s ok'",
            r"npx jest a.js -t 'adds \(1\+1\)'"
        ]
    );
}

#[test]
fn paths_outside_cwd_stay_absolute() {
    assert_eq!(
        commands("go", "/other/x_test.go", "/r", GO_TEST),
        ["go test -run '^TestAdd$' /other"]
    );
    assert_eq!(
        commands("go", "/root/x_test.go", "/r", GO_TEST),
        ["go test -run '^TestAdd$' /root"]
    );
}

#[test]
fn unknown_lang_has_no_targets() {
    assert_eq!(
        commands("cobol", "/r/a.cobol", "/r", "fn main() {}"),
        Vec::<String>::new()
    );
}
