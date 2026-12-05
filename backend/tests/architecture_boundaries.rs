use std::{
    fs,
    path::{Path, PathBuf},
};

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
    for context in [
        "community",
        "identity",
        "statistics",
        "operations",
        "direct_messages",
    ] {
        for path in rust_sources(&source_root().join(context).join("domain")) {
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
    for context in [
        "audit",
        "identity",
        "community",
        "operations",
        "statistics",
        "direct_messages",
    ] {
        for layer in ["local", "remote"] {
            let base = source_root().join(context).join("north");
            for path in [base.join(format!("{layer}.rs")), base.join(layer)] {
                if !path.exists() {
                    continue;
                }
                for path in rust_sources(&path) {
                    let source = fs::read_to_string(&path).unwrap();
                    for forbidden in ["sqlx::", "adapter::", "PgPool", "PgConnection"] {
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
