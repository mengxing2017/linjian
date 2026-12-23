use std::{
    fs,
    path::{Path, PathBuf},
};

const SPLIT_CONTEXTS: &[&str] = &[
    "community",
    "content_publication",
    "direct_messages",
    "identity",
    "miniapp_users",
    "operations",
    "outbox",
    "schools",
    "source_access",
    "statistics",
    "verifications",
];

const SPLIT_POSTGRES_CONTEXTS: &[&str] = &[
    "content_publication",
    "direct_messages",
    "identity",
    "miniapp_users",
    "operations",
    "outbox",
    "source_access",
    "verifications",
];

fn rust_sources(path: &Path) -> Vec<PathBuf> {
    if path.is_file() {
        return vec![path.to_path_buf()];
    }
    let mut sources = Vec::new();
    for entry in fs::read_dir(path).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            sources.extend(rust_sources(&path));
        } else if path.extension().is_some_and(|extension| extension == "rs") {
            sources.push(path);
        }
    }
    sources.sort();
    sources
}

fn source_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("src")
}

#[test]
fn production_module_entries_only_declare_and_reexport() {
    let forbidden = [
        "fn", "struct", "enum", "impl", "trait", "type", "const", "static",
    ];
    for path in rust_sources(&source_root()) {
        if path.file_name().is_none_or(|name| name != "mod.rs") {
            continue;
        }
        let source = fs::read_to_string(&path).unwrap();
        for line in source
            .lines()
            .filter(|line| !line.trim_start().starts_with("//"))
        {
            for token in
                line.split(|character: char| !character.is_alphanumeric() && character != '_')
            {
                assert!(
                    !forbidden.contains(&token),
                    "{} defines {token} instead of a module facade",
                    path.display()
                );
            }
        }
    }
}

#[test]
fn governed_domains_do_not_depend_on_transport_or_adapters() {
    for context in SPLIT_CONTEXTS {
        let root = source_root().join(context);
        for path in [root.join("domain.rs"), root.join("domain")]
            .iter()
            .filter(|path| path.exists())
            .flat_map(|path| rust_sources(path))
        {
            let source = fs::read_to_string(&path).unwrap();
            for forbidden in [
                "axum::",
                "sqlx::",
                "reqwest::",
                "argon2::",
                "south::adapter",
            ] {
                assert!(
                    !source.contains(forbidden),
                    "{} depends on {forbidden}",
                    path.display()
                );
            }
        }
    }
}

#[test]
fn governed_north_layers_use_ports_instead_of_concrete_repositories() {
    for context in SPLIT_CONTEXTS.iter().copied().chain(["audit"]) {
        for layer in ["local", "remote"] {
            let base = source_root().join(context).join("north");
            for path in [base.join(format!("{layer}.rs")), base.join(layer)] {
                if !path.exists() {
                    continue;
                }
                for path in rust_sources(&path) {
                    if context == "miniapp_users" && path.ends_with("north/local/phone.rs") {
                        continue;
                    }
                    let source = fs::read_to_string(&path).unwrap();
                    let forbidden = ["sqlx::", "adapter::", "PgPool", "PgConnection", "reqwest::"];
                    for forbidden in forbidden
                        .into_iter()
                        .chain((layer == "remote").then_some("south::"))
                    {
                        assert!(
                            !source.contains(forbidden),
                            "{} depends on {forbidden}",
                            path.display()
                        );
                    }
                }
            }
        }
    }
}

#[test]
fn split_local_entrypoints_only_declare_and_reexport() {
    for context in SPLIT_CONTEXTS {
        let path = source_root().join(context).join("north/local.rs");
        let source = fs::read_to_string(&path)
            .unwrap()
            .replace("#[cfg(test)]", "");
        for line in source
            .split(';')
            .map(str::trim)
            .filter(|line| !line.is_empty())
        {
            assert!(
                line.starts_with("mod ")
                    || line.starts_with("pub mod ")
                    || line.starts_with("pub(crate) mod ")
                    || line.starts_with("pub use "),
                "{} contains implementation: {line}",
                path.display(),
            );
        }
    }
}

#[test]
fn split_services_do_not_expose_their_stores() {
    for context in SPLIT_CONTEXTS {
        for path in rust_sources(&source_root().join(context).join("north/local")) {
            let source = fs::read_to_string(&path).unwrap();
            for token in ["pub fn store(", "(pub R)"] {
                assert!(
                    !source.contains(token),
                    "{} contains {token}",
                    path.display()
                );
            }
        }
    }
}

#[test]
fn operations_and_direct_messages_do_not_restore_context_wide_dispatch() {
    for (context, domain_entry, legacy_dispatch) in [
        ("operations", "domain.rs", "pub enum Command {"),
        ("direct_messages", "domain/model.rs", "pub enum Operation {"),
    ] {
        let root = source_root().join(context);
        for (file, forbidden) in [
            ("north/local.rs", "fn execute("),
            ("south/port.rs", "pub trait Store:"),
            (domain_entry, legacy_dispatch),
        ] {
            let path = root.join(file);
            let source = fs::read_to_string(&path).unwrap();
            assert!(
                !source.contains(forbidden),
                "{} contains {forbidden}",
                path.display()
            );
        }
    }
}

#[test]
fn split_postgres_entrypoints_do_not_execute_use_cases() {
    for context in SPLIT_POSTGRES_CONTEXTS {
        let path = source_root()
            .join(context)
            .join("south/adapter/postgres.rs");
        let source = fs::read_to_string(&path).unwrap().to_ascii_lowercase();
        for forbidden in [
            "async fn ",
            "sqlx::query",
            "include_str!",
            ".begin(",
            ".commit(",
            "select ",
            "insert into ",
            "delete from ",
        ] {
            assert!(
                !source.contains(forbidden),
                "{} contains {forbidden}",
                path.display()
            );
        }
    }
}

#[test]
fn direct_message_postgres_uses_scoped_commands_only() {
    let root = source_root().join("direct_messages/south/adapter");
    for path in [root.join("postgres.rs"), root.join("postgres")]
        .iter()
        .flat_map(|path| rust_sources(path))
    {
        let source = fs::read_to_string(&path).unwrap();
        for forbidden in ["enum Operation", "Operation::", "fn execute("] {
            assert!(
                !source.contains(forbidden),
                "{} contains {forbidden}",
                path.display()
            );
        }
    }
}
