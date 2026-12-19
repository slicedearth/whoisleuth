//! Optional offline trial only. The host supplies at most one 384px RGBA
//! raster and one compact grid. No allocator or host imports in the hot path.
use std::cell::RefCell;

const PIXELS: usize = 384 * 384 * 4;
const GRID: usize = 12 * 12;

#[repr(C)]
struct Input {
    pixels: [u8; PIXELS],
    target: [u8; GRID * 4],
    offsets: [u32; GRID],
}

thread_local! {
    static INPUT: RefCell<Input> = const { RefCell::new(Input {
        pixels: [0; PIXELS], target: [0; GRID * 4], offsets: [0; GRID]
    }) };
}

// Single-threaded worker: host writes the three slices between score calls.
#[unsafe(no_mangle)]
pub extern "C" fn input() -> *mut u8 {
    INPUT.with(|data| data.as_ptr().cast())
}

#[unsafe(no_mangle)]
pub extern "C" fn score(start: usize, count: usize, limit: u32) -> u32 {
    INPUT.with_borrow(|data| {
        let mut sum = 0;
        for (index, &offset) in data.offsets[..count].iter().enumerate() {
            let a = start + offset as usize;
            let b = index * 4;
            if data.pixels[a + 3] < 224 || data.target[b + 3] < 224 {
                sum += 765;
            } else {
                for c in 0..3 {
                    sum += u32::from(data.pixels[a + c].abs_diff(data.target[b + c]));
                }
            }
            if sum > limit {
                break;
            }
        }
        sum
    })
}
