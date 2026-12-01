use crate::business::{Result, require};
use std::io::Cursor;

pub const MAX_BYTES: usize = 512 * 1024;
pub const POLICY_VERSION: i32 = 1;

pub fn validate(bytes: &[u8]) -> Result<()> {
    require(
        !bytes.is_empty() && bytes.len() <= MAX_BYTES,
        "二维码图片不能超过 512 KiB",
    )?;
    let reader = image::ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| crate::business::Error::Invalid("二维码图片格式无效".into()))?;
    let format = reader.format();
    require(
        matches!(
            format,
            Some(image::ImageFormat::Png | image::ImageFormat::Jpeg)
        ),
        "二维码仅支持静态 PNG/JPEG",
    )?;
    let (width, height) = reader
        .into_dimensions()
        .map_err(|_| crate::business::Error::Invalid("二维码图片无法解码".into()))?;
    require(
        width.min(height) >= 256
            && width.max(height) <= 1600
            && u64::from(width) * u64::from(height) <= 2_560_000,
        "二维码短边须至少 256px、长边不能超过 1600px",
    )?;
    if format == Some(image::ImageFormat::Png) {
        let decoder = image::codecs::png::PngDecoder::new(Cursor::new(bytes))
            .map_err(|_| crate::business::Error::Invalid("PNG 无效".into()))?;
        require(
            !decoder
                .is_apng()
                .map_err(|_| crate::business::Error::Invalid("PNG 无效".into()))?,
            "二维码不支持 APNG 动图",
        )?;
    }
    super::validate(bytes)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn picture(width: u32, height: u32, format: image::ImageFormat) -> Vec<u8> {
        let mut output = Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(width, height)
            .write_to(&mut output, format)
            .unwrap();
        output.into_inner()
    }

    #[test]
    fn accepts_static_png_and_jpeg_at_dimension_boundaries() {
        for format in [image::ImageFormat::Png, image::ImageFormat::Jpeg] {
            for (width, height) in [(256, 256), (256, 1600), (1600, 1600)] {
                validate(&picture(width, height, format)).unwrap();
            }
        }
    }

    #[test]
    fn checks_real_byte_boundary_on_a_decodable_image() {
        let mut bytes = picture(256, 256, image::ImageFormat::Jpeg);
        bytes.resize(MAX_BYTES, 0);
        validate(&bytes).unwrap();
        bytes.push(0);
        assert!(validate(&bytes).is_err());
    }

    #[test]
    fn rejects_wrong_dimensions_formats_and_corruption() {
        for (width, height) in [(255, 256), (256, 255), (1601, 256), (256, 1601)] {
            assert!(validate(&picture(width, height, image::ImageFormat::Png)).is_err());
        }
        for format in [image::ImageFormat::Gif, image::ImageFormat::WebP] {
            assert!(validate(&picture(256, 256, format)).is_err());
        }
        assert!(validate(&[]).is_err());
        assert!(validate(b"fake.png").is_err());
        let mut broken = picture(256, 256, image::ImageFormat::Png);
        broken.truncate(broken.len() / 2);
        assert!(validate(&broken).is_err());
    }

    #[test]
    fn rejects_animated_png() {
        fn chunk(kind: &[u8; 4], data: &[u8]) -> Vec<u8> {
            let mut output = (data.len() as u32).to_be_bytes().to_vec();
            output.extend_from_slice(kind);
            output.extend_from_slice(data);
            let mut crc = u32::MAX;
            for byte in &output[4..] {
                crc ^= u32::from(*byte);
                for _ in 0..8 {
                    crc = (crc >> 1) ^ (0xedb88320 & 0u32.wrapping_sub(crc & 1));
                }
            }
            output.extend_from_slice(&(!crc).to_be_bytes());
            output
        }
        let mut bytes = picture(256, 256, image::ImageFormat::Png);
        let mut controls = chunk(b"acTL", &[0, 0, 0, 1, 0, 0, 0, 0]);
        let mut frame = vec![0; 26];
        frame[4..8].copy_from_slice(&256u32.to_be_bytes());
        frame[8..12].copy_from_slice(&256u32.to_be_bytes());
        frame[21] = 1;
        frame[23] = 10;
        controls.extend(chunk(b"fcTL", &frame));
        bytes.splice(33..33, controls);
        super::super::validate(&bytes).unwrap();
        assert!(validate(&bytes).unwrap_err().to_string().contains("APNG"));
    }
}
