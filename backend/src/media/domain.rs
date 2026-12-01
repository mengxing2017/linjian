use crate::business::{Error, Result, require};
use image::{AnimationDecoder, ImageDecoder, ImageReader, Limits};
use std::io::Cursor;
pub mod post_image;
pub mod qr;
pub mod static_image;
pub fn validate(bytes: &[u8]) -> Result<(String, u32, u32)> {
    let (format, image) = validated_image(bytes, 8192, 8192, 24_000_000, false)?;
    Ok((format.to_mime_type().into(), image.width(), image.height()))
}

fn validated_image(
    bytes: &[u8],
    max_width: u32,
    max_height: u32,
    max_pixels: u64,
    orient: bool,
) -> Result<(image::ImageFormat, image::DynamicImage)> {
    require(
        !bytes.is_empty() && bytes.len() <= post_image::MAX_UPLOAD_BYTES,
        "图片不能超过 5 MiB",
    )?;
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| Error::Invalid("图片格式无效".into()))?;
    let format = reader
        .format()
        .ok_or_else(|| Error::Invalid("图片格式无效".into()))?;
    require(
        matches!(
            format,
            image::ImageFormat::Png
                | image::ImageFormat::Jpeg
                | image::ImageFormat::Gif
                | image::ImageFormat::WebP
        ),
        "仅支持 PNG/JPEG/GIF/WebP",
    )?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(max_width.min(8192));
    limits.max_image_height = Some(max_height.min(8192));
    limits.max_alloc = Some(100_000_000);
    reader.limits(limits.clone());
    let mut decoder = reader
        .into_decoder()
        .map_err(|_| Error::Invalid("图片损坏或尺寸过大".into()))?;
    let (width, height) = decoder.dimensions();
    require(
        width > 0
            && height > 0
            && u64::from(width) * u64::from(height) <= max_pixels.min(24_000_000),
        "图片像素超过限制",
    )?;
    let orientation = if orient {
        decoder
            .orientation()
            .map_err(|_| Error::Invalid("图片方向信息无效".into()))?
    } else {
        image::metadata::Orientation::NoTransforms
    };
    let animated = match format {
        image::ImageFormat::Gif => {
            let mut d = image::codecs::gif::GifDecoder::new(Cursor::new(bytes))
                .map_err(|_| Error::Invalid("GIF 无效".into()))?;
            d.set_limits(limits.clone())
                .map_err(|_| Error::Invalid("GIF 尺寸过大".into()))?;
            Some(frames(d.into_frames())?)
        }
        image::ImageFormat::WebP => {
            let mut d = image::codecs::webp::WebPDecoder::new(Cursor::new(bytes))
                .map_err(|_| Error::Invalid("WebP 无效".into()))?;
            d.set_limits(limits.clone())
                .map_err(|_| Error::Invalid("WebP 尺寸过大".into()))?;
            if d.has_animation() {
                Some(frames(d.into_frames())?)
            } else {
                None
            }
        }
        image::ImageFormat::Png => {
            let mut d = image::codecs::png::PngDecoder::new(Cursor::new(bytes))
                .map_err(|_| Error::Invalid("PNG 无效".into()))?;
            d.set_limits(limits)
                .map_err(|_| Error::Invalid("PNG 尺寸过大".into()))?;
            if d.is_apng().map_err(|_| Error::Invalid("PNG 无效".into()))? {
                Some(frames(
                    d.apng()
                        .map_err(|_| Error::Invalid("APNG 无效".into()))?
                        .into_frames(),
                )?)
            } else {
                None
            }
        }
        _ => None,
    };
    let mut image = match animated {
        Some(image) => image,
        None => image::DynamicImage::from_decoder(decoder)
            .map_err(|_| Error::Invalid("图片损坏或尺寸过大".into()))?,
    };
    image.apply_orientation(orientation);
    Ok((format, image))
}
fn frames(frames: image::Frames<'_>) -> Result<image::DynamicImage> {
    let mut pixels = 0_u64;
    let mut first = None;
    for (index, frame) in frames.enumerate() {
        let frame = frame.map_err(|_| Error::Invalid("动图帧损坏".into()))?;
        pixels += u64::from(frame.buffer().width()) * u64::from(frame.buffer().height());
        require(
            index < 100 && pixels <= 100_000_000,
            "动图超过 100 帧或累计像素限制",
        )?;
        if first.is_none() {
            first = Some(image::DynamicImage::ImageRgba8(frame.into_buffer()));
        }
    }
    first.ok_or_else(|| Error::Invalid("动图没有可显示的帧".into()))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_headers_without_decodable_pixels() {
        assert!(validate(b"\x89PNG\r\n\x1a\n").is_err());
        let img = image::DynamicImage::new_rgb8(3, 2);
        let mut b = Cursor::new(Vec::new());
        img.write_to(&mut b, image::ImageFormat::Png).unwrap();
        assert_eq!(validate(b.get_ref()).unwrap(), ("image/png".into(), 3, 2));
    }
}
pub fn feed_thumbnail(bytes: &[u8]) -> Result<Vec<u8>> {
    let image = image::load_from_memory(bytes).map_err(|_| Error::Invalid("图片无效".into()))?;
    let encode = |edge, quality| -> Result<Vec<u8>> {
        let resized = image.thumbnail(edge, edge).to_rgba8();
        let opaque = image::RgbImage::from_fn(resized.width(), resized.height(), |column, row| {
            let pixel = resized.get_pixel(column, row);
            let alpha = u32::from(pixel[3]);
            image::Rgb([0, 1, 2].map(|channel| {
                ((u32::from(pixel[channel]) * alpha + 255 * (255 - alpha)) / 255) as u8
            }))
        });
        let mut output = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut output, quality)
            .encode_image(&opaque)
            .map_err(|_| Error::Unavailable)?;
        Ok(output)
    };
    let output = encode(320, 72)?;
    if output.len() > 25 * 1024 {
        encode(240, 60)
    } else {
        Ok(output)
    }
}

#[cfg(test)]
mod thumbnail_tests {
    use super::*;
    #[test]
    fn thumbnail_is_bounded_decodable_and_keeps_original_bytes_intact() {
        let original =
            image::DynamicImage::ImageRgba8(image::RgbaImage::from_fn(1200, 900, |column, row| {
                image::Rgba([
                    (column % 256) as u8,
                    (row % 256) as u8,
                    ((column * row) % 256) as u8,
                    160,
                ])
            }));
        let mut buffer = Cursor::new(Vec::new());
        original
            .write_to(&mut buffer, image::ImageFormat::Png)
            .unwrap();
        let bytes = buffer.into_inner();
        let before = bytes.clone();
        let thumbnail = feed_thumbnail(&bytes).unwrap();
        let decoded = image::load_from_memory(&thumbnail).unwrap();
        assert!(decoded.width() <= 320 && decoded.height() <= 320);
        assert_eq!(
            image::guess_format(&thumbnail).unwrap(),
            image::ImageFormat::Jpeg
        );
        assert!(thumbnail.len() < bytes.len());
        assert_eq!(bytes, before);
        assert!(feed_thumbnail(b"invalid image").is_err());
    }
}
