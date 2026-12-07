#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Mode {
    #[default]
    Bounded,
    Immediate,
    Legacy,
}

impl Mode {
    pub fn from_env() -> Result<Self, String> {
        Self::parse(crate::config::optional_env("LINJIAN_HTTP_ADMISSION_MODE")?.as_deref())
    }

    fn parse(value: Option<&str>) -> Result<Self, String> {
        match value {
            None | Some("bounded") => Ok(Self::Bounded),
            Some("immediate") => Ok(Self::Immediate),
            Some("legacy") => Ok(Self::Legacy),
            Some(_) => {
                Err("LINJIAN_HTTP_ADMISSION_MODE must be bounded, immediate or legacy".to_owned())
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Mode;

    #[test]
    fn admission_modes_are_explicit_and_invalid_values_do_not_fall_back() {
        assert_eq!(Mode::parse(None).unwrap(), Mode::Bounded);
        for (value, expected) in [
            ("bounded", Mode::Bounded),
            ("immediate", Mode::Immediate),
            ("legacy", Mode::Legacy),
        ] {
            assert_eq!(Mode::parse(Some(value)).unwrap(), expected);
        }
        for value in ["", "0", "unlimited", "Bounded", " bounded "] {
            assert!(Mode::parse(Some(value)).is_err());
        }
    }
}
