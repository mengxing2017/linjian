use crate::{
    business::{Error, Result},
    identity::{
        domain::captcha::{CHARACTERS, Generated},
        south::port::captcha::Generator,
    },
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use image::{ImageFormat, Rgb, RgbImage};
use ring::rand::{SecureRandom, SystemRandom};
use std::{
    io::Cursor,
    sync::{Arc, Mutex},
};

mod memory;

#[derive(Clone)]
pub struct Engine {
    state: Arc<Mutex<memory::State>>,
    permits: Arc<tokio::sync::Semaphore>,
}

impl Default for Engine {
    fn default() -> Self {
        Self {
            state: Arc::default(),
            permits: Arc::new(tokio::sync::Semaphore::new(4)),
        }
    }
}

impl Engine {
    pub fn cleanup(&self) -> Result<()> {
        self.state.lock().map_err(|_| Error::Unavailable)?.cleanup();
        Ok(())
    }

    pub async fn render(&self, origin: &str) -> Result<Generated> {
        let permit = self
            .permits
            .clone()
            .try_acquire_owned()
            .map_err(|_| Error::CaptchaRateLimited(1))?;
        let engine = self.clone();
        let origin = origin.to_owned();
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            engine.generate(&origin)
        })
        .await
        .map_err(|_| Error::Unavailable)?
    }
}

impl Generator for Engine {
    async fn render(&self, origin: &str) -> Result<Generated> {
        Engine::render(self, origin).await
    }
    fn generate(&self, _origin: &str) -> Result<Generated> {
        let random = SystemRandom::new();
        let mut bytes = [0; 32];
        random.fill(&mut bytes).map_err(|_| Error::Unavailable)?;
        let token: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        let mut answer = String::new();
        while answer.len() < 4 {
            random.fill(&mut bytes).map_err(|_| Error::Unavailable)?;
            for byte in bytes {
                let bound = (256 / CHARACTERS.len()) * CHARACTERS.len();
                if (byte as usize) < bound && answer.len() < 4 {
                    answer.push(CHARACTERS[byte as usize % CHARACTERS.len()] as char);
                }
            }
        }
        random.fill(&mut bytes).map_err(|_| Error::Unavailable)?;
        let mut image = RgbImage::from_pixel(130, 40, Rgb([247, 249, 252]));
        for (index, character) in answer.bytes().enumerate() {
            let glyph = glyph(character);
            let offset_x = 9 + index as i32 * 30 + (bytes[index] % 4) as i32;
            let offset_y = 6 + (bytes[index + 4] % 7) as i32;
            let slope = (bytes[index + 8] % 5) as i32 - 2;
            for (row, pattern) in glyph.iter().enumerate() {
                for column in 0..5 {
                    if pattern & (1 << (4 - column)) != 0 {
                        for vertical in 0..3 {
                            for horizontal in 0..3 {
                                let pixel_x = offset_x
                                    + column * 3
                                    + horizontal
                                    + (row as i32 - 3) * slope / 3;
                                let pixel_y = offset_y + row as i32 * 3 + vertical;
                                if (0..130).contains(&pixel_x) && (0..40).contains(&pixel_y) {
                                    image.put_pixel(
                                        pixel_x as u32,
                                        pixel_y as u32,
                                        Rgb([
                                            35 + bytes[index] % 65,
                                            40 + bytes[index + 4] % 65,
                                            80 + bytes[index + 8] % 65,
                                        ]),
                                    );
                                }
                            }
                        }
                    }
                }
            }
        }
        for _ in 0..120 {
            random.fill(&mut bytes).map_err(|_| Error::Unavailable)?;
            image.put_pixel(
                bytes[0] as u32 % 130,
                bytes[1] as u32 % 40,
                Rgb([170, 180, 195]),
            );
        }
        let mut png = Cursor::new(Vec::new());
        image
            .write_to(&mut png, ImageFormat::Png)
            .map_err(|_| Error::Unavailable)?;
        if png.get_ref().len() > 32 * 1024 {
            return Err(Error::Unavailable);
        }
        Ok(Generated {
            token,
            image_data_url: format!(
                "data:image/png;base64,{}",
                STANDARD.encode(png.into_inner())
            ),
            answer,
        })
    }
}

fn glyph(character: u8) -> [u8; 7] {
    match character {
        b'2' => [14, 17, 1, 2, 4, 8, 31],
        b'3' => [30, 1, 1, 14, 1, 1, 30],
        b'4' => [2, 6, 10, 18, 31, 2, 2],
        b'5' => [31, 16, 16, 30, 1, 1, 30],
        b'6' => [14, 16, 16, 30, 17, 17, 14],
        b'7' => [31, 1, 2, 4, 8, 8, 8],
        b'8' => [14, 17, 17, 14, 17, 17, 14],
        b'9' => [14, 17, 17, 15, 1, 1, 14],
        b'A' => [14, 17, 17, 31, 17, 17, 17],
        b'B' => [30, 17, 17, 30, 17, 17, 30],
        b'C' => [14, 17, 16, 16, 16, 17, 14],
        b'D' => [30, 17, 17, 17, 17, 17, 30],
        b'E' => [31, 16, 16, 30, 16, 16, 31],
        b'F' => [31, 16, 16, 30, 16, 16, 16],
        b'G' => [14, 17, 16, 23, 17, 17, 15],
        b'H' => [17, 17, 17, 31, 17, 17, 17],
        b'J' => [7, 2, 2, 2, 18, 18, 12],
        b'K' => [17, 18, 20, 24, 20, 18, 17],
        b'M' => [17, 27, 21, 21, 17, 17, 17],
        b'N' => [17, 25, 25, 21, 19, 19, 17],
        b'P' => [30, 17, 17, 30, 16, 16, 16],
        b'Q' => [14, 17, 17, 17, 21, 18, 13],
        b'R' => [30, 17, 17, 30, 20, 18, 17],
        b'S' => [15, 16, 16, 14, 1, 1, 30],
        b'T' => [31, 4, 4, 4, 4, 4, 4],
        b'U' => [17, 17, 17, 17, 17, 17, 14],
        b'V' => [17, 17, 17, 17, 17, 10, 4],
        b'W' => [17, 17, 17, 21, 21, 21, 10],
        b'X' => [17, 17, 10, 4, 10, 17, 17],
        b'Y' => [17, 17, 10, 4, 4, 4, 4],
        b'Z' => [31, 1, 2, 4, 8, 16, 31],
        _ => unreachable!(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_png_and_transient_answer() {
        let engine = Engine::default();
        let generated = engine.generate("https://admin.example.com").unwrap();
        assert!(crate::identity::domain::captcha::valid_token(
            &generated.token
        ));
        let bytes = STANDARD
            .decode(
                generated
                    .image_data_url
                    .strip_prefix("data:image/png;base64,")
                    .unwrap(),
            )
            .unwrap();
        let image = image::load_from_memory(&bytes).unwrap();
        assert_eq!((image.width(), image.height()), (130, 40));
        assert!(bytes.len() < 32768);
        assert_eq!(generated.answer.len(), 4);
        assert!(
            generated
                .answer
                .bytes()
                .all(|value| CHARACTERS.contains(&value))
        );
        for character in CHARACTERS {
            assert!(glyph(*character).iter().any(|row| *row != 0));
        }
    }
}
