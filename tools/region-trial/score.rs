//! One disposable worker, no imports or heap allocation. The caller writes
//! one bounded raster, one sample grid and one inflated scanline at a time.
#![no_std]

#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
compile_error!("Requires a single-threaded wasm32 instance");

#[panic_handler]
fn failed(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

const PIXELS: usize = 384 * 384 * 4;
const GRID: usize = 12 * 12;

#[repr(C)]
struct Input {
    pixels: [u8; PIXELS],
    target: [u8; GRID * 4],
    offsets: [u32; GRID],
}

struct Scratch {
    input: Input,
    hits: [Hit; CAP],
    line: [u8; ROW + 1],
    above: [u8; ROW],
}

fn with_scratch<T>(work: impl FnOnce(&mut Scratch) -> T) -> T {
    static mut SPACE: Scratch = Scratch {
        input: Input {
            pixels: [0; PIXELS],
            target: [0; GRID * 4],
            offsets: [0; GRID],
        },
        hits: [[0; 3]; CAP],
        line: [0; ROW + 1],
        above: [0; ROW],
    };
    // SAFETY: one non-shared instance, no host imports or re-entrant
    // calls. No reference escapes. The host only copies bytes between calls.
    unsafe { work(&mut *(&raw mut SPACE)) }
}

#[unsafe(no_mangle)]
pub extern "C" fn input() -> *mut u8 {
    with_scratch(|s| (&raw mut s.input).cast())
}

#[inline(always)]
fn error(data: &Input, start: usize, count: usize, limit: u32) -> u32 {
    let mut sum = 0;
    for (index, &offset) in data.offsets[..count].iter().enumerate() {
        let a = start.checked_add(offset as usize).unwrap();
        assert!(a <= PIXELS - 4);
        let b = index * 4;
        let px = &data.pixels[a..a + 4];
        let ref_px = &data.target[b..b + 4];
        if px[3] < 224 || ref_px[3] < 224 {
            sum += 765;
        } else {
            for c in 0..3 {
                sum += u32::from(px[c].abs_diff(ref_px[c]));
            }
        }
        if sum > limit {
            break;
        }
    }
    sum
}
#[unsafe(no_mangle)]
pub extern "C" fn score(start: usize, count: usize, limit: u32) -> u32 {
    assert!(start < PIXELS && (1..=GRID).contains(&count));
    with_scratch(|s| error(&s.input, start, count, limit))
}

const CAP: usize = 20;
// Integer cost then y and x, matching the stable order within a scale.
type Hit = [u32; 3];
#[unsafe(no_mangle)]
pub extern "C" fn results() -> *mut u32 {
    with_scratch(|s| s.hits.as_mut_ptr().cast())
}
#[unsafe(no_mangle)]
pub extern "C" fn sweep(
    width: u32,
    height: u32,
    w: u32,
    h: u32,
    stride: u32,
    count: usize,
) -> usize {
    assert!(
        width <= 384
            && height <= 384
            && w >= 12
            && h >= 12
            && w <= width
            && h <= height
            && (2..=4).contains(&stride)
            && (1..=36).contains(&count)
    );
    with_scratch(|s| {
        let (data, arr) = (&s.input, &mut s.hits);
        let mut n: usize = 0;
        let mut y = 0;
        loop {
            let mut x = 0;
            loop {
                let bound = if n < CAP { u32::MAX } else { arr[CAP - 1][0] };
                let cost = error(data, ((y * width + x) * 4) as usize, count, bound);
                if cost < bound {
                    let hit = [cost, y, x];
                    let neighbour = arr[..n].iter().position(|&[_, py, px]| {
                        w.saturating_sub(x.abs_diff(px)) * h.saturating_sub(y.abs_diff(py)) * 2
                            >= w * h
                    });
                    if neighbour.is_none_or(|j| arr[j][0] > cost) {
                        if let Some(j) = neighbour {
                            arr.copy_within(j + 1..n, j);
                            n -= 1;
                        }
                        let mut k = n.min(CAP - 1);
                        while k > 0 && hit < arr[k - 1] {
                            arr[k] = arr[k - 1];
                            k -= 1;
                        }
                        arr[k] = hit;
                        n = (n + 1).min(CAP);
                    }
                }
                if x == width - w {
                    break;
                }
                x = (x + stride).min(width - w);
            }
            if y == height - h {
                break;
            }
            y = (y + stride).min(height - h);
        }
        n
    })
}

// PNG filter method 0, RGB8 or RGBA8. Save the previous line after
// reconstruction. The first row of a new image never reads older pixels.
const ROW: usize = 10_000 * 4;

#[unsafe(no_mangle)]
pub extern "C" fn line() -> *mut u8 {
    with_scratch(|s| s.line.as_mut_ptr())
}

#[inline]
fn paeth(a: u8, b: u8, c: u8) -> u8 {
    let da = i16::from(b) - i16::from(c);
    let db = i16::from(a) - i16::from(c);
    let dc = (da + db).abs();
    if da.abs() <= db.abs() && da.abs() <= dc {
        a
    } else if db.abs() <= dc {
        b
    } else {
        c
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn reconstruct(width: usize, channels: usize, first: u32) -> bool {
    if !(1..=ROW / 4).contains(&width) || !matches!(channels, 3 | 4) {
        return false;
    }
    with_scratch(|s| {
        let (line, previous) = (&mut s.line, &mut s.above);
        let filter = line[0];
        if filter > 4 {
            return false;
        }
        let row = &mut line[1..=width * channels];
        let above = &mut previous[..width * channels];
        if first != 0 {
            above.fill(0);
        }
        match filter {
            0 => {}
            1 => {
                for i in channels..row.len() {
                    row[i] = row[i].wrapping_add(row[i - channels]);
                }
            }
            2 => {
                for (sample, up) in row.iter_mut().zip(above.iter()) {
                    *sample = sample.wrapping_add(*up);
                }
            }
            _ => {
                for i in 0..row.len() {
                    let left = if i < channels { 0 } else { row[i - channels] };
                    let up = above[i];
                    let predictor = if filter == 3 {
                        ((u16::from(left) + u16::from(up)) / 2) as u8
                    } else {
                        paeth(left, up, if i < channels { 0 } else { above[i - channels] })
                    };
                    row[i] = row[i].wrapping_add(predictor);
                }
            }
        }
        above.copy_from_slice(row);
        true
    })
}
