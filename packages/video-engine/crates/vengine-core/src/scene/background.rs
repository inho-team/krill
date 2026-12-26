use std::collections::VecDeque;
use std::sync::{Arc, Mutex, Weak};

use tiny_skia::Pixmap;

const MAX_BYTES: usize = 64 * 1024 * 1024;
static BACKGROUNDS: Mutex<VecDeque<Arc<Pixmap>>> = Mutex::new(VecDeque::new());

/// Remembers only the last background per scene; the pixels actually kept are limited across all scenes.
pub struct BackgroundCache<K> {
    last: Mutex<Option<Entry<K>>>,
}

struct Entry<K> {
    key: K,
    size: (u32, u32),
    pixels: Weak<Pixmap>,
}

impl<K> Default for BackgroundCache<K> {
    /// A new scene does not refer to the previous scene's pixels.
    fn default() -> Self {
        Self {
            last: Mutex::new(None),
        }
    }
}

impl<K: PartialEq> BackgroundCache<K> {
    /// Copies the background when the key and pm size repeat. paint must draw the whole screen regardless of earlier pixels.
    pub fn draw(&self, pm: &mut Pixmap, key: K, paint: impl FnOnce(&mut Pixmap)) {
        if pm.data().len() > MAX_BYTES {
            return paint(pm);
        }
        let size = (pm.width(), pm.height());
        let mut last = self.last.lock().unwrap_or_else(|e| e.into_inner());
        let Some(entry) = last.as_mut().filter(|e| e.key == key && e.size == size) else {
            *last = Some(Entry {
                key,
                size,
                pixels: Weak::new(),
            });
            drop(last);
            return paint(pm);
        };
        if let Some(pixels) = entry.pixels.upgrade() {
            drop(last);
            pm.data_mut().copy_from_slice(pixels.data());
            return;
        }
        paint(pm);
        let pixels = Arc::new(pm.clone());
        entry.pixels = Arc::downgrade(&pixels);
        let mut pool = BACKGROUNDS.lock().unwrap_or_else(|e| e.into_inner());
        pool.retain(|p| Arc::weak_count(p) != 0);
        let mut bytes = pool.iter().map(|p| p.data().len()).sum::<usize>() + pixels.data().len();
        while bytes > MAX_BYTES {
            let Some(old) = pool.pop_front() else { break };
            bytes -= old.data().len();
        }
        pool.push_back(pixels);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tiny_skia::Color;

    /// Checks that pixels drawn over the output do not leak into the next frame and that a size or key change redraws.
    #[test]
    fn isolates_pixels_and_invalidates_on_view_or_size_change() {
        let cache = BackgroundCache::default();
        let mut pm = Pixmap::new(3, 2).unwrap();
        for _ in 0..2 {
            cache.draw(&mut pm, 1, |p| p.fill(Color::WHITE));
        }
        pm.fill(Color::BLACK);
        cache.draw(&mut pm, 1, |_| panic!("a still screen was redrawn"));
        assert!(pm.data().iter().all(|&b| b == 255));
        cache.draw(&mut pm, 2, |p| p.fill(Color::BLACK));
        assert_eq!(pm.data()[0], 0);
        cache.draw(&mut pm, 2, |p| p.fill(Color::BLACK));
        let mut resized = Pixmap::new(2, 3).unwrap();
        cache.draw(&mut resized, 2, |p| p.fill(Color::WHITE));
        assert_eq!(resized.data()[0], 255);
    }

    /// Checks that each key gets its own background even when parallel calls finish out of order.
    #[test]
    fn concurrent_seeks_keep_the_requested_background() {
        use rayon::prelude::*;
        let cache = BackgroundCache::default();
        (0..512).into_par_iter().for_each(|i| {
            let key = (i / 8 % 3) as u8;
            let mut pm = Pixmap::new(4, 4).unwrap();
            cache.draw(&mut pm, key, |p| p.fill(Color::from_rgba8(key, 0, 0, 255)));
            assert_eq!(pm.data()[0], key);
        });
    }
}
