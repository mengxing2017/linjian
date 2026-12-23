use serde::{Deserialize, Deserializer, Serialize};
use std::{collections::HashMap, sync::LazyLock};

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Tone {
    Scarlet,
    Amber,
    Jade,
    Cyan,
    Blue,
    Plum,
    Rose,
    Slate,
}

pub fn deserialize_tone<'de, D: Deserializer<'de>>(
    value: D,
) -> Result<Option<Option<Tone>>, D::Error> {
    Option::<Tone>::deserialize(value).map(Some)
}

#[derive(Deserialize)]
struct Record {
    tone: Tone,
    offset: usize,
    length: usize,
}

#[derive(Deserialize)]
struct Index {
    home: HashMap<String, String>,
    service: HashMap<String, String>,
    records: HashMap<String, Record>,
}

#[derive(Serialize)]
pub struct Visual {
    version: u8,
    asset_key: &'static str,
    tone: Tone,
}

static INDEX: LazyLock<Index> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../assets/operation-icons-v2-index.json"
    ))
    .expect("valid generated operation icon index")
});
static PNGS: &[u8] = include_bytes!("../../../assets/operation-icons-v2.bin");

fn visual(mapping: &'static HashMap<String, String>, key: &str, tone: Option<Tone>) -> Visual {
    let known = mapping.get(key);
    let asset_key = known.map_or("fallback", String::as_str);
    Visual {
        version: 2,
        asset_key,
        tone: known.and(tone).unwrap_or(INDEX.records[asset_key].tone),
    }
}

pub fn home(key: &str, tone: Option<Tone>) -> Visual {
    visual(&INDEX.home, key, tone)
}

pub fn service(key: &str, tone: Option<Tone>) -> Visual {
    visual(&INDEX.service, key, tone)
}

pub fn png(key: &str) -> Option<&'static [u8]> {
    let record = INDEX.records.get(key)?;
    PNGS.get(record.offset..record.offset.checked_add(record.length)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::operations::domain::{home_entries, services};

    #[test]
    fn all_catalog_icon_keys_resolve_to_visible_v2_assets() {
        assert_eq!(INDEX.home.len(), home_entries::icons().count());
        assert_eq!(INDEX.service.len(), services::icons::catalog().count());
        for (key, visual) in home_entries::icons()
            .map(|icon| (icon.key, home(icon.key, None)))
            .chain(services::icons::catalog().map(|icon| (icon.name, service(icon.name, None))))
        {
            assert_ne!(visual.asset_key, "fallback", "{key}");
            let image = image::load_from_memory(png(visual.asset_key).unwrap())
                .unwrap()
                .to_rgba8();
            assert_eq!(image.dimensions(), (72, 72));
            assert!(image.pixels().any(|pixel| pixel[3] == 255), "{key}");
        }
        assert_eq!(home("unknown", Some(Tone::Rose)).tone, Tone::Slate);
        assert_eq!(home("book", Some(Tone::Rose)).tone, Tone::Rose);
        assert!(png("unknown").is_none());
    }
}
