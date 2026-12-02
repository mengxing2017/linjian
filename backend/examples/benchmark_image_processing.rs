//! Offline synthetic image microbenchmark. Never run as a service startup check.
use linjian_api::media::domain::static_image;
use std::time::Instant;

fn main() {
    let mut state = 0x12345678_u32;
    for (name, width, height, noisy) in [
        ("photo-like", 4000, 3000, false),
        ("noise", 2400, 1600, true),
        ("small", 800, 600, false),
    ] {
        let pixels = image::RgbImage::from_fn(width, height, |x, y| {
            state ^= state << 13;
            state ^= state >> 17;
            state ^= state << 5;
            let noise = (state & 31) as u8;
            if noisy {
                image::Rgb([state as u8, (state >> 8) as u8, (state >> 16) as u8])
            } else {
                image::Rgb([
                    ((x * 200 / width) as u8).saturating_add(noise),
                    ((y * 200 / height) as u8).saturating_add(noise),
                    ((x * y / width / height * 100) as u8).saturating_add(noise),
                ])
            }
        });
        let mut bytes = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 72)
            .encode_image(&pixels)
            .unwrap();
        let mut elapsed = Vec::new();
        let mut output_size = (0, 0, 0);
        for _ in 0..4 {
            let start = Instant::now();
            let output = static_image::prepare(&bytes, 8192, 8192, 24_000_000).unwrap();
            elapsed.push(start.elapsed().as_secs_f64() * 1000.0);
            output_size = (output.width, output.height, output.bytes.len());
        }
        elapsed.sort_by(f64::total_cmp);
        println!(
            "{name}: input={} bytes; median={:.1}ms; output={output_size:?}",
            bytes.len(),
            (elapsed[1] + elapsed[2]) / 2.0
        );
    }
}
