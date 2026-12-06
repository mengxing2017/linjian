use crate::business::{Error, Result, require};

pub const MAX_UPLOAD_BYTES: usize = 5 * 1024 * 1024;
pub const MAX_STORED_BYTES: usize = 1024 * 1024;
pub fn processing_version(purpose: &str) -> Option<&'static str> {
    match purpose {
        "post_image" => Some(super::post_image::PROCESSING_VERSION),
        "feedback_evidence" => Some("feedback_jpeg_v2"),
        _ => None,
    }
}

pub fn validate_processing(purpose: &str, version: Option<&str>) -> Result<()> {
    require(
        version == processing_version(purpose),
        "图片处理策略已更新，请重新选择图片上传",
    )
}

pub struct ProcessedImage {
    pub bytes: Vec<u8>,
    pub mime_type: String,
    pub width: u32,
    pub height: u32,
}

pub fn prepare(
    bytes: &[u8],
    max_width: u32,
    max_height: u32,
    max_pixels: u64,
) -> Result<ProcessedImage> {
    prepare_with_encoder(bytes, max_width, max_height, max_pixels, false)
}

pub(crate) fn prepare_legacy(
    bytes: &[u8],
    max_width: u32,
    max_height: u32,
    max_pixels: u64,
) -> Result<ProcessedImage> {
    prepare_with_encoder(bytes, max_width, max_height, max_pixels, true)
}

fn prepare_with_encoder(
    bytes: &[u8],
    max_width: u32,
    max_height: u32,
    max_pixels: u64,
    legacy: bool,
) -> Result<ProcessedImage> {
    let (_, original) = super::validated_image(bytes, max_width, max_height, max_pixels, true)?;
    // One encode per size. Avoid spending CPU on three qualities at every size.
    for (edge, quality) in [(1600, 72), (1280, 62), (1024, 55)] {
        let resized = resize(&original, edge, legacy)?;
        let opaque = if !resized.color().has_alpha() {
            resized.into_rgb8()
        } else {
            let resized = resized.to_rgba8();
            image::RgbImage::from_fn(resized.width(), resized.height(), |column, row| {
                let pixel = resized.get_pixel(column, row);
                let alpha = u32::from(pixel[3]);
                image::Rgb([0, 1, 2].map(|channel| {
                    ((u32::from(pixel[channel]) * alpha + 255 * (255 - alpha)) / 255) as u8
                }))
            })
        };
        let mut output = Vec::new();
        if legacy {
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut output, quality)
                .encode_image(&opaque)
                .map_err(|_| Error::Unavailable)?;
        } else {
            output = turbojpeg::compress(
                turbojpeg::Image {
                    pixels: opaque.as_raw().as_slice(),
                    width: opaque.width() as usize,
                    pitch: opaque.width() as usize * 3,
                    height: opaque.height() as usize,
                    format: turbojpeg::PixelFormat::RGB,
                },
                quality.into(),
                turbojpeg::Subsamp::None,
            )
            .map_err(|_| Error::Unavailable)?
            .to_vec();
        }
        if output.len() <= MAX_STORED_BYTES {
            validate_output(&output)?;
            return Ok(ProcessedImage {
                bytes: output,
                mime_type: "image/jpeg".into(),
                width: opaque.width(),
                height: opaque.height(),
            });
        }
    }
    Err(Error::Invalid(
        "图片压缩后仍超过 1 MiB，请裁剪后重试".into(),
    ))
}

fn resize(original: &image::DynamicImage, edge: u32, legacy: bool) -> Result<image::DynamicImage> {
    if original.width().max(original.height()) <= edge {
        return Ok(original.clone());
    }
    if legacy {
        return Ok(original.thumbnail(edge, edge));
    }
    let ratio = f64::from(edge) / f64::from(original.width().max(original.height()));
    let width = (f64::from(original.width()) * ratio).round().max(1.0) as u32;
    let height = (f64::from(original.height()) * ratio).round().max(1.0) as u32;
    let mut output = image::DynamicImage::new(width, height, original.color());
    let options = fast_image_resize::ResizeOptions::new()
        .resize_alg(fast_image_resize::ResizeAlg::Convolution(
            fast_image_resize::FilterType::Box,
        ))
        .use_alpha(false);
    fast_image_resize::Resizer::new()
        .resize(original, &mut output, &options)
        .map_err(|_| Error::Unavailable)?;
    Ok(output)
}

pub fn validate_output(bytes: &[u8]) -> Result<()> {
    require(
        !bytes.is_empty() && bytes.len() <= MAX_STORED_BYTES,
        "图片压缩后仍超过 1 MiB，请裁剪后重试",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn processing_versions_require_the_current_policy() {
        for purpose in ["feedback_evidence", "post_image", "avatar"] {
            assert!(validate_processing(purpose, processing_version(purpose)).is_ok());
            assert!(validate_processing(purpose, Some("unknown")).is_err());
        }
        for (purpose, old) in [
            ("post_image", "post_jpeg_v1"),
            ("feedback_evidence", "feedback_jpeg_v1"),
        ] {
            assert!(validate_processing(purpose, None).is_err());
            assert!(validate_processing(purpose, Some(old)).is_err());
        }
    }

    #[test]
    fn output_limit_is_inclusive() {
        assert!(validate_output(&[]).is_err());
        assert!(validate_output(&vec![0; MAX_STORED_BYTES]).is_ok());
        assert!(validate_output(&vec![0; MAX_STORED_BYTES + 1]).is_err());
        assert!(prepare(&vec![0; MAX_UPLOAD_BYTES + 1], 8192, 8192, 24_000_000).is_err());
    }

    #[test]
    fn small_transparent_images_are_white_jpegs_without_upscaling() {
        let mut input = Cursor::new(Vec::new());
        image::DynamicImage::new_rgba8(7, 5)
            .write_to(&mut input, image::ImageFormat::Png)
            .unwrap();
        let output = prepare(input.get_ref(), 8192, 8192, 24_000_000).unwrap();
        assert_eq!((output.width, output.height), (7, 5));
        assert_eq!(output.mime_type, "image/jpeg");
        let image = image::load_from_memory(&output.bytes).unwrap().to_rgb8();
        assert!(
            image
                .pixels()
                .all(|pixel| pixel.0.iter().all(|value| *value > 250))
        );
        assert_eq!(
            output.bytes,
            prepare(input.get_ref(), 8192, 8192, 24_000_000)
                .unwrap()
                .bytes
        );
    }

    #[test]
    fn resize_preserves_aspect_ratio_color_depth_and_transparent_pixels() {
        for original in [
            image::DynamicImage::new_rgba8(2401, 3),
            image::DynamicImage::ImageRgba16(image::ImageBuffer::new(3, 2401)),
        ] {
            let output = resize(&original, 1600, false).unwrap();
            let legacy = resize(&original, 1600, true).unwrap();
            assert_eq!(output.color(), original.color());
            assert_eq!(
                (output.width(), output.height()),
                (legacy.width(), legacy.height())
            );
            assert!(output.to_rgba16().pixels().all(|pixel| pixel.0 == [0; 4]));
        }
    }
    #[test]
    fn large_noisy_images_converge_and_respect_input_dimensions() {
        let image =
            image::DynamicImage::ImageRgb8(image::RgbImage::from_fn(2400, 1600, |column, row| {
                let hash = column.wrapping_mul(73856093) ^ row.wrapping_mul(19349663);
                image::Rgb([hash as u8, (hash >> 8) as u8, (hash >> 16) as u8])
            }));
        let mut input = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut input, 72)
            .encode_image(&image)
            .unwrap();
        assert!(
            input.len() > MAX_STORED_BYTES && input.len() <= MAX_UPLOAD_BYTES,
            "input bytes: {}",
            input.len()
        );
        let output = prepare(&input, 8192, 8192, 24_000_000).unwrap();
        assert!(output.bytes.len() <= MAX_STORED_BYTES);
        assert!(output.width <= 1600 && output.height <= 1600);
        let decoded = image::load_from_memory(&output.bytes).unwrap();
        assert_eq!(
            (decoded.width(), decoded.height()),
            (output.width, output.height)
        );
        assert!(prepare(&input, 2000, 8192, 24_000_000).is_err());
        assert!(prepare(&input, 8192, 8192, 1_000_000).is_err());
    }

    #[test]
    fn animations_are_static_but_all_frames_are_checked() {
        let mut input = Vec::new();
        {
            let mut encoder = image::codecs::gif::GifEncoder::new(&mut input);
            for _ in 0..2 {
                encoder
                    .encode_frame(image::Frame::new(image::RgbaImage::from_pixel(
                        5,
                        3,
                        image::Rgba([255, 0, 0, 255]),
                    )))
                    .unwrap();
            }
        }
        let output = prepare(&input, 8192, 8192, 24_000_000).unwrap();
        assert_eq!((output.width, output.height), (5, 3));
        assert_eq!(
            image::guess_format(&output.bytes).unwrap(),
            image::ImageFormat::Jpeg
        );
        input.truncate(input.len() - 10);
        assert!(prepare(&input, 8192, 8192, 24_000_000).is_err());
    }

    #[test]
    fn orientation_is_applied_and_exif_is_not_copied() {
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new(&mut jpeg)
            .encode_image(&image::DynamicImage::new_rgb8(7, 5))
            .unwrap();
        let exif = b"Exif\0\0II\x2a\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0\x06\0\0\0\0\0\0\0";
        let mut input = vec![0xff, 0xd8, 0xff, 0xe1];
        input.extend_from_slice(&((exif.len() + 2) as u16).to_be_bytes());
        input.extend_from_slice(exif);
        input.extend_from_slice(&jpeg[2..]);
        let output = prepare(&input, 8192, 8192, 24_000_000).unwrap();
        assert_eq!((output.width, output.height), (5, 7));
        assert!(!output.bytes.windows(4).any(|window| window == b"Exif"));
        input.resize(MAX_UPLOAD_BYTES, 0);
        assert!(prepare(&input, 8192, 8192, 24_000_000).is_ok());
        input.push(0);
        assert!(prepare(&input, 8192, 8192, 24_000_000).is_err());
    }

    #[test]
    fn excessive_frames_are_not_accepted_by_static_conversion() {
        let mut input = Vec::new();
        {
            let mut encoder = image::codecs::gif::GifEncoder::new(&mut input);
            for _ in 0..101 {
                encoder
                    .encode_frame(image::Frame::new(image::RgbaImage::new(2, 2)))
                    .unwrap();
            }
        }
        assert!(prepare(&input, 8192, 8192, 24_000_000).is_err());
    }
}
