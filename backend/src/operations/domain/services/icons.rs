use serde::Serialize;

#[derive(Serialize)]
pub struct Icon {
    pub name: &'static str,
    pub label: &'static str,
    pub group: &'static str,
    #[serde(skip)]
    pub png: &'static str,
}

pub fn catalog() -> impl Iterator<Item = Icon> {
    include_str!("../../../../assets/service-icons-v1.tsv")
        .lines()
        .filter_map(|line| {
            let mut fields = line.split('\t');
            Some(Icon {
                name: fields.next()?,
                label: fields.next()?,
                group: fields.next()?,
                png: fields.next()?,
            })
        })
}

#[cfg(test)]
#[test]
fn catalog_icons_have_unique_names_and_valid_pngs() {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let mut names = std::collections::BTreeSet::new();
    for icon in catalog() {
        assert!(names.insert(icon.name));
        assert!(icon.name.bytes().all(|byte| byte.is_ascii_lowercase()));
        assert!(!icon.label.is_empty() && !icon.group.is_empty());
        let bytes = STANDARD.decode(icon.png).unwrap();
        let image = image::load_from_memory_with_format(&bytes, image::ImageFormat::Png).unwrap();
        assert_eq!((image.width(), image.height()), (48, 48));
    }
    assert!(names.contains("service") && names.len() >= 30);
}
