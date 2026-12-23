use serde::Serialize;

#[derive(Serialize)]
pub struct Icon {
    pub name: &'static str,
    pub label: &'static str,
    pub group: &'static str,
}

pub fn catalog() -> impl Iterator<Item = Icon> {
    include_str!("../../../../assets/service-icons.tsv")
        .lines()
        .filter_map(|line| {
            let mut fields = line.split('\t');
            Some(Icon {
                name: fields.next()?,
                label: fields.next()?,
                group: fields.next()?,
            })
        })
}

#[cfg(test)]
#[test]
fn catalog_icons_have_unique_names_and_labels() {
    let mut names = std::collections::BTreeSet::new();
    for icon in catalog() {
        assert!(names.insert(icon.name));
        assert!(icon.name.bytes().all(|byte| byte.is_ascii_lowercase()));
        assert!(!icon.label.is_empty() && !icon.group.is_empty());
    }
    assert!(names.contains("service") && names.len() >= 30);
}
