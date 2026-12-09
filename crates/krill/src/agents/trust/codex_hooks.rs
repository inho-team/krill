use std::io;
use std::path::Path;

use toml_edit::{DocumentMut, Item, Table, TableLike, value};

use super::{atomic, invalid};

pub(in crate::agents) fn approve(home: &Path, approvals: &[(String, String)]) -> io::Result<bool> {
    atomic::edit(&home.join("config.toml"), true, |text| {
        edit(text, approvals)
    })
}

fn edit(text: &str, approvals: &[(String, String)]) -> io::Result<Option<String>> {
    let mut doc = text.parse::<DocumentMut>().map_err(invalid)?;
    let hooks = table(doc.as_table_mut(), "hooks")?;
    let state = table(hooks, "state")?;
    let mut changed = false;
    for (key, hash) in approvals {
        let entry = table(state, key)?;
        if entry.get("trusted_hash").and_then(Item::as_str) != Some(hash) {
            drop(entry.insert("trusted_hash", value(hash)));
            changed = true;
        }
    }
    Ok(changed.then(|| doc.to_string()))
}

fn table<'a>(parent: &'a mut dyn TableLike, key: &str) -> io::Result<&'a mut dyn TableLike> {
    if !parent.contains_key(key) {
        let mut table = Table::new();
        table.set_implicit(true);
        drop(parent.insert(key, Item::Table(table)));
    }
    parent
        .get_mut(key)
        .and_then(Item::as_table_like_mut)
        .ok_or_else(|| invalid(format!("Codex hook setting {key:?} must be a TOML table")))
}
