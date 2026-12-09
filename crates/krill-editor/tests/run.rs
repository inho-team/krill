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
