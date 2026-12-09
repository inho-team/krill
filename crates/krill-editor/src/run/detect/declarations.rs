use tree_sitter::Node;

use crate::lang::Grammar;

use super::{ancestors, child, node_text};
use crate::run::TargetKind;

type Names = (String, Vec<String>, Option<String>);

pub(super) fn names(
    grammar: Grammar,
    kind: TargetKind,
    name: Node<'_>,
    site: Node<'_>,
    root: Node<'_>,
    text: &str,
) -> Option<Names> {
    let mut title = node_text(name, text);
    let valid = match (grammar, kind) {
        (Grammar::Rust, TargetKind::Test) => rust_test(site, text),
        (Grammar::Go, TargetKind::Test) => go_test(title, site, text),
        (Grammar::Go, TargetKind::Main) => child(root, "package_clause")
            .and_then(|node| child(node, "package_identifier"))
            .is_some_and(|node| node_text(node, text) == "main"),
        (Grammar::Python, TargetKind::Test) => python_test(site, text),
        (Grammar::Python, TargetKind::Main) => {
            title = "__main__";
            true
        }
        (Grammar::Java, TargetKind::Test) => java_test(site, text),
        (Grammar::Java, TargetKind::Main) => java_main(site, text),
        (Grammar::Kotlin, TargetKind::Test) => kotlin_test(site, text),
        (Grammar::CSharp, TargetKind::Test) => csharp_test(site, text),
        (Grammar::CSharp, TargetKind::Main) if site.kind() == "global_statement" => {
            title = "Program";
            true
        }
        (Grammar::CSharp, TargetKind::Main) => has_static_modifier(site, text),
        _ => true,
    };
    valid.then(|| {
        (
            title.into(),
            scopes(grammar, site, text),
            package(grammar, site, root, text),
        )
    })
}

fn rust_test(site: Node<'_>, text: &str) -> bool {
    let mut earlier = site.prev_named_sibling();
    while let Some(attribute) = earlier {
        earlier = attribute.prev_named_sibling();
        match attribute.kind() {
            "line_comment" | "block_comment" => continue,
            "attribute_item" => {}
            _ => break,
        }
        let identifier = child(attribute, "attribute").and_then(|node| node.named_child(0));
        if let Some(identifier) = identifier {
            let name = identifier.child_by_field_name("name").unwrap_or(identifier);
            if node_text(name, text) == "test" {
                return true;
            }
        }
    }
    false
}

fn go_test(name: &str, site: Node<'_>, text: &str) -> bool {
    if name
        .strip_prefix("Test")
        .and_then(|tail| tail.chars().next())
        .is_some_and(char::is_lowercase)
    {
        return false;
    }
    let Some(parameters) = site.child_by_field_name("parameters") else {
        return false;
    };
    let mut cursor = parameters.walk();
    let mut children = parameters
        .named_children(&mut cursor)
        .filter(|n| n.kind() != "comment");
    let Some(parameter) = children
        .next()
        .filter(|p| p.kind() == "parameter_declaration")
    else {
        return false;
    };
    if children.next().is_some() {
        return false;
    }
    let count = parameter
        .children_by_field_name("name", &mut parameter.walk())
        .count();
    let qualifier = parameter
        .child_by_field_name("type")
        .filter(|node| node.kind() == "pointer_type")
        .and_then(|node| child(node, "qualified_type"));
    count <= 1
        && qualifier.is_some_and(|node| {
            node.child_by_field_name("package")
                .is_some_and(|pkg| node_text(pkg, text) == "testing")
                && node
                    .child_by_field_name("name")
                    .is_some_and(|kind| node_text(kind, text) == "T")
        })
}

fn python_test(site: Node<'_>, text: &str) -> bool {
    let Some(parent) = site.parent() else {
        return false;
    };
    let container = if parent.kind() == "decorated_definition" {
        parent.parent()
    } else {
        Some(parent)
    };
    container.is_some_and(|node| {
        node.kind() == "module"
            || (node.kind() == "block"
                && node.parent().is_some_and(|owner| {
                    owner.kind() == "class_definition"
                        && owner
                            .child_by_field_name("name")
                            .is_some_and(|name| node_text(name, text).starts_with("Test"))
                }))
    })
}

fn java_test(site: Node<'_>, text: &str) -> bool {
    let mut modifiers = child(site, "modifiers")
        .into_iter()
        .chain(std::iter::once(site));
    modifiers.any(|parent| {
        parent
            .named_children(&mut parent.walk())
            .filter(|node| matches!(node.kind(), "marker_annotation" | "annotation"))
            .filter_map(|annotation| annotation.child_by_field_name("name"))
            .any(|name| {
                matches!(
                    last_part(node_text(name, text)),
                    "Test" | "ParameterizedTest" | "RepeatedTest"
                )
            })
    })
}

fn java_main(site: Node<'_>, text: &str) -> bool {
    let Some(modifiers) = child(site, "modifiers") else {
        return false;
    };
    if !modifiers
        .children(&mut modifiers.walk())
        .any(|node| node.kind() == "static")
    {
        return false;
    }
    let Some(parameters) = site.child_by_field_name("parameters") else {
        return false;
    };
    let mut cursor = parameters.walk();
    let mut declared = parameters
        .named_children(&mut cursor)
        .filter(|node| node.kind() == "formal_parameter");
    let Some(parameter) = declared.next() else {
        return false;
    };
    let ty = parameter.child_by_field_name("type");
    if declared.next().is_some() {
        return false;
    }
    ty.is_some_and(|ty| {
        let array_element = ty
            .child_by_field_name("element")
            .filter(|_| ty.kind() == "array_type");
        let element =
            array_element.or_else(|| parameter.child_by_field_name("dimensions").map(|_| ty));
        element.is_some_and(|element| last_part(node_text(element, text)) == "String")
    })
}

fn kotlin_test(site: Node<'_>, text: &str) -> bool {
    child(site, "modifiers").is_some_and(|modifiers| {
        modifiers
            .named_children(&mut modifiers.walk())
            .filter(|node| node.kind() == "annotation")
            .filter_map(|node| {
                child(node, "user_type").or_else(|| {
                    child(node, "constructor_invocation").and_then(|ctor| child(ctor, "user_type"))
                })
            })
            .any(|ty| last_part(node_text(ty, text)) == "Test")
    })
}

fn csharp_test(site: Node<'_>, text: &str) -> bool {
    let mut cursor = site.walk();
    for list in site
        .named_children(&mut cursor)
        .filter(|node| node.kind() == "attribute_list")
    {
        for attribute in list.named_children(&mut list.walk()) {
            let Some(name) = attribute.child_by_field_name("name") else {
                continue;
            };
            let name = last_part(node_text(name, text));
            let name = name.strip_suffix("Attribute").unwrap_or(name);
            if matches!(
                name,
                "Fact" | "Theory" | "Test" | "TestCase" | "TestMethod" | "DataTestMethod"
            ) {
                return true;
            }
        }
    }
    false
}

fn has_static_modifier(site: Node<'_>, text: &str) -> bool {
    site.named_children(&mut site.walk())
        .any(|modifier| modifier.kind() == "modifier" && node_text(modifier, text) == "static")
}

fn scopes(grammar: Grammar, site: Node<'_>, text: &str) -> Vec<String> {
    let mut scopes: Vec<_> = ancestors(site)
        .filter_map(|node| {
            match (grammar, node.kind()) {
                (Grammar::Rust, "mod_item")
                | (Grammar::Python, "class_definition")
                | (Grammar::Java, "class_declaration")
                | (
                    Grammar::CSharp,
                    "class_declaration" | "struct_declaration" | "record_declaration",
                ) => node.child_by_field_name("name"),
                (Grammar::Kotlin, "class_declaration") => child(node, "type_identifier"),
                _ => None,
            }
            .map(|name| node_text(name, text).into())
        })
        .collect();
    if grammar == Grammar::Python {
        scopes.truncate(1);
    }
    scopes.reverse();
    scopes
}

fn package(grammar: Grammar, site: Node<'_>, root: Node<'_>, text: &str) -> Option<String> {
    let name = match grammar {
        Grammar::Java => child(root, "package_declaration").and_then(|node| {
            child(node, "scoped_identifier").or_else(|| child(node, "identifier"))
        }),
        Grammar::Kotlin => child(root, "package_header").and_then(|node| child(node, "identifier")),
        Grammar::CSharp => return csharp_namespace(site, root, text),
        _ => None,
    }?;
    Some(node_text(name, text).into())
}

fn csharp_namespace(site: Node<'_>, root: Node<'_>, text: &str) -> Option<String> {
    let mut namespaces: Vec<_> = ancestors(site)
        .filter(|n| n.kind() == "namespace_declaration")
        .filter_map(|n| n.child_by_field_name("name"))
        .map(|n| node_text(n, text))
        .collect();
    if let Some(name) = child(root, "file_scoped_namespace_declaration")
        .and_then(|node| node.child_by_field_name("name"))
    {
        namespaces.push(node_text(name, text));
    }
    namespaces.reverse();
    (!namespaces.is_empty()).then(|| namespaces.join("."))
}

fn last_part(name: &str) -> &str {
    name.rsplit(['.', ':']).next().unwrap_or(name)
}
