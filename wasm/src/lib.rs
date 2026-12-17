// One instance per worker. The caller copies decimal strings into the input
// area and copies the generated prefix before asking for the next batch.
use num_bigint::BigInt;
use num_traits::ToPrimitive;
use std::cell::RefCell;

const BATCH: usize = 512;
struct Fixed {
    cx: BigInt,
    cy: BigInt,
    x: BigInt,
    y: BigInt,
    bits: usize,
    escape: BigInt,
}
struct Orbit {
    cx: f64,
    cy: f64,
    x: f64,
    y: f64,
    fixed: Option<Fixed>,
    input: [u8; 4096],
    output: [f64; 2 * BATCH],
}
thread_local! {
    static DATA:RefCell<Orbit>=RefCell::new(Orbit{
        cx:0.,cy:0.,x:0.,y:0.,fixed:None,
        input:[0;4096],output:[0.;2*BATCH],
    });
}
#[no_mangle]
pub extern "C" fn input() -> *mut u8 {
    DATA.with(|o| o.borrow_mut().input.as_mut_ptr())
}
#[no_mangle]
pub extern "C" fn output() -> *const f64 {
    DATA.with(|o| o.borrow().output.as_ptr())
}

fn as_float(x: &BigInt, bits: usize) -> f64 {
    let low = (x.bits() as usize).saturating_sub(64);
    (x >> low).to_f64().unwrap() * 2f64.powi(low as i32 - bits as i32)
}

#[no_mangle]
pub extern "C" fn reset(cx: f64, cy: f64, bits: usize, n: usize) {
    DATA.with(|o| {
        let mut a = o.borrow_mut();
        a.cx = cx;
        a.cy = cy;
        a.x = 0.;
        a.y = 0.;
        a.fixed = if bits == 0 {
            None
        } else {
            let (x, y) = std::str::from_utf8(&a.input[..n])
                .unwrap()
                .split_once(',')
                .unwrap();
            Some(Fixed {
                cx: x.parse().unwrap(),
                cy: y.parse().unwrap(),
                bits,
                x: BigInt::from(0),
                y: BigInt::from(0),
                escape: BigInt::from(4) << (2 * bits),
            })
        };
    });
}

// A negative length marks the first escaped step, included in the output.
#[no_mangle]
pub extern "C" fn advance(n: usize) -> i32 {
    DATA.with(|o| {
        let a = &mut *o.borrow_mut();
        for i in 0..n.min(BATCH) {
            let escaped = if let Some(f) = &mut a.fixed {
                let xx = &f.x * &f.x;
                let yy = &f.y * &f.y;
                f.y = ((&f.x * &f.y) >> (f.bits - 1)) + &f.cy;
                f.x = ((xx - yy) >> f.bits) + &f.cx;
                a.x = as_float(&f.x, f.bits);
                a.y = as_float(&f.y, f.bits);
                &f.x * &f.x + &f.y * &f.y > f.escape
            } else {
                let x = a.x * a.x - a.y * a.y + a.cx;
                a.y = 2. * a.x * a.y + a.cy;
                a.x = x;
                x * x + a.y * a.y > 4.
            };
            a.output[2 * i] = a.x;
            a.output[2 * i + 1] = a.y;
            if escaped {
                return -((i + 1) as i32);
            }
        }
        n.min(BATCH) as i32
    })
}
