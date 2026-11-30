use crate::business::{Error, Result, require};
use image::{
    ImageEncoder, ImageReader,
    codecs::png::{CompressionType, FilterType, PngEncoder},
};
use std::io::Cursor;

pub const TRANSFORMER_VERSION: i32 = 1;

pub struct LogoImage {
    pub variant: &'static str,
    pub width: u32,
    pub bytes: Vec<u8>,
}

pub fn generate(bytes: &[u8]) -> Result<Vec<LogoImage>> {
    require(
        !bytes.is_empty() && bytes.len() <= 2 * 1024 * 1024,
        "Logo 不能超过 2 MiB",
    )?;
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| Error::Invalid("Logo 格式无效".into()))?;
    let format = reader
        .format()
        .ok_or_else(|| Error::Invalid("Logo 格式无效".into()))?;
    require(
        matches!(
            format,
            image::ImageFormat::Png | image::ImageFormat::Jpeg | image::ImageFormat::WebP
        ),
        "Logo 仅支持静态 PNG/JPEG/WebP",
    )?;
    let (width, height) = reader
        .into_dimensions()
        .map_err(|_| Error::Invalid("Logo 尺寸无效".into()))?;
    require(
        (128..=2048).contains(&width) && (128..=2048).contains(&height),
        "Logo 宽高必须在 128–2048 px 之间",
    )?;
    require(
        width * 5 >= height * 4 && width * 4 <= height * 5,
        "Logo 长宽比必须在 0.8–1.25 之间",
    )?;
    match format {
        image::ImageFormat::Png => {
            let decoder = image::codecs::png::PngDecoder::new(Cursor::new(bytes))
                .map_err(|_| Error::Invalid("Logo PNG 无效".into()))?;
            require(
                !decoder
                    .is_apng()
                    .map_err(|_| Error::Invalid("Logo PNG 无效".into()))?,
                "Logo 不支持动画图片",
            )?;
        }
        image::ImageFormat::WebP => {
            let decoder = image::codecs::webp::WebPDecoder::new(Cursor::new(bytes))
                .map_err(|_| Error::Invalid("Logo WebP 无效".into()))?;
            require(!decoder.has_animation(), "Logo 不支持动画图片")?;
        }
        _ => {}
    }
    let decoded =
        image::load_from_memory(bytes).map_err(|_| Error::Invalid("Logo 图片损坏".into()))?;
    require(
        decoded.to_rgba8().pixels().any(|pixel| pixel.0[3] != 0),
        "Logo 不能完全透明",
    )?;
    let mut output = Vec::new();
    for (variant, size) in [("miniapp", 128), ("web", 256), ("web-large", 512)] {
        let resized = decoded
            .resize(size, size, image::imageops::FilterType::Lanczos3)
            .to_rgba8();
        let mut canvas = image::RgbaImage::new(size, size);
        image::imageops::overlay(
            &mut canvas,
            &resized,
            i64::from((size - resized.width()) / 2),
            i64::from((size - resized.height()) / 2),
        );
        let mut encoded = Vec::new();
        PngEncoder::new_with_quality(&mut encoded, CompressionType::Best, FilterType::Adaptive)
            .write_image(canvas.as_raw(), size, size, image::ExtendedColorType::Rgba8)
            .map_err(|_| Error::Unavailable)?;
        require(
            variant != "miniapp" || encoded.len() <= 32 * 1024,
            "Logo 小图超过 32 KiB，请选择图案更简洁的图片",
        )?;
        output.push(LogoImage {
            variant,
            width: size,
            bytes: encoded,
        });
    }
    Ok(output)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(width: u32, height: u32, transparent: bool) -> Vec<u8> {
        let image = image::RgbaImage::from_pixel(
            width,
            height,
            image::Rgba([20, 80, 120, if transparent { 0 } else { 255 }]),
        );
        let mut bytes = Cursor::new(Vec::new());
        image.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
        bytes.into_inner()
    }

    #[test]
    fn generates_static_bounded_square_images_without_cropping() {
        let images = generate(&png(160, 128, false)).unwrap();
        for image in images {
            let decoded = image::load_from_memory(&image.bytes).unwrap().to_rgba8();
            assert_eq!(decoded.dimensions(), (image.width, image.width));
            assert_eq!(decoded.get_pixel(0, 0).0[3], 0);
            assert!(image.variant != "miniapp" || image.bytes.len() <= 32768);
        }
    }

    #[test]
    fn rejects_invalid_logos() {
        for bytes in [
            vec![],
            vec![0; 2 * 1024 * 1024 + 1],
            png(64, 64, false),
            png(2049, 128, false),
            png(256, 128, false),
            png(128, 128, true),
        ] {
            assert!(generate(&bytes).is_err());
        }
        let mut gif = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(128, 128)
            .write_to(&mut gif, image::ImageFormat::Gif)
            .unwrap();
        assert!(generate(gif.get_ref()).is_err());
    }

    #[test]
    fn supplied_default_logo_fits_the_miniapp_budget() {
        let bytes = include_bytes!(
            "../../../frontend/apps/miniapp/src/static/branding/linjian-logo-128.png"
        );
        assert!(generate(bytes).unwrap()[0].bytes.len() <= 32768);
    }

    #[test]
    fn rejects_high_entropy_images_that_exceed_the_small_image_budget() {
        let mut seed = 17_u32;
        let image = image::RgbaImage::from_fn(128, 128, |_, _| {
            let channels = [0, 1, 2, 3].map(|_| {
                seed ^= seed << 13;
                seed ^= seed >> 17;
                seed ^= seed << 5;
                seed as u8
            });
            image::Rgba(channels)
        });
        let mut bytes = Cursor::new(Vec::new());
        image.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
        assert!(
            matches!(generate(bytes.get_ref()), Err(Error::Invalid(message)) if message.contains("32 KiB"))
        );
    }
}
