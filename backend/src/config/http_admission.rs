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

#[derive(Clone, Copy, Debug)]
pub struct QueueSettings {
    pub active: usize,
    pub capacity: usize,
    pub wait_ms: u64,
}

#[derive(Clone, Copy, Debug)]
pub struct Queues {
    pub read: QueueSettings,
    pub write: QueueSettings,
    pub other: QueueSettings,
}

impl Default for Queues {
    fn default() -> Self {
        Self {
            read: QueueSettings {
                active: 32,
                capacity: 128,
                wait_ms: 150,
            },
            write: QueueSettings {
                active: 16,
                capacity: 284,
                wait_ms: 1500,
            },
            other: QueueSettings {
                active: 16,
                capacity: 16,
                wait_ms: 100,
            },
        }
    }
}

impl Queues {
    pub fn from_env() -> Result<Self, String> {
        let mut settings = Self::default();
        for (class, queue) in [
            ("READ", &mut settings.read),
            ("WRITE", &mut settings.write),
            ("OTHER", &mut settings.other),
        ] {
            let parse =
                |suffix: &str, default: u64, minimum: u64, maximum: u64| -> Result<u64, String> {
                    let name = format!("LINJIAN_HTTP_{class}_{suffix}");
                    Self::parse_value(
                        &name,
                        crate::config::optional_env(&name)?.as_deref(),
                        default,
                        minimum,
                        maximum,
                    )
                };
            queue.active = parse("ACTIVE", queue.active as u64, 1, 64)? as usize;
            queue.capacity = parse("QUEUE_CAPACITY", queue.capacity as u64, 0, 8192)? as usize;
            queue.wait_ms = parse("QUEUE_WAIT_MS", queue.wait_ms, 0, 2000)?;
        }
        Ok(settings)
    }

    fn parse_value(
        name: &str,
        value: Option<&str>,
        default: u64,
        minimum: u64,
        maximum: u64,
    ) -> Result<u64, String> {
        let parsed = value
            .map(str::parse::<u64>)
            .transpose()
            .map_err(|_| format!("{name} must be an integer in {minimum}..={maximum}"))?
            .unwrap_or(default);
        if !(minimum..=maximum).contains(&parsed) {
            return Err(format!("{name} must be in {minimum}..={maximum}"));
        }
        Ok(parsed)
    }
}

#[cfg(test)]
mod tests {
    use super::Mode;

    #[test]
    fn omitted_queue_settings_use_the_validated_write_profile() {
        let queues = super::Queues::default();
        assert_eq!(queues.write.active, 16);
        assert_eq!(queues.write.active + queues.write.capacity, 300);
        assert_eq!(queues.write.wait_ms, 1500);
        assert_eq!(queues.read.active, 32);
        assert_eq!(queues.read.capacity, 128);
        assert_eq!(queues.read.wait_ms, 150);
    }

    #[test]
    fn queue_settings_are_bounded_without_silent_fallback() {
        for value in ["", "-1", "unlimited", "65"] {
            assert!(super::Queues::parse_value("ACTIVE", Some(value), 16, 1, 64).is_err());
        }
        assert_eq!(
            super::Queues::parse_value("ACTIVE", None, 16, 1, 64).unwrap(),
            16
        );
        assert_eq!(
            super::Queues::parse_value("CAPACITY", Some("0"), 64, 0, 8192).unwrap(),
            0
        );
    }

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
