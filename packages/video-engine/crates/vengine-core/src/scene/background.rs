use std::collections::VecDeque;
use std::sync::{Arc, Mutex, Weak};

use tiny_skia::Pixmap;

const MAX_BYTES: usize = 64 * 1024 * 1024;
static BACKGROUNDS: Mutex<VecDeque<Arc<Pixmap>>> = Mutex::new(VecDeque::new());

/// 장면마다 마지막 배경의 상태만 기억하며 실제 픽셀 보관량은 모든 장면을 합쳐 제한한다.
pub struct BackgroundCache<K> {
    last: Mutex<Option<Entry<K>>>,
}

struct Entry<K> {
    key: K,
    size: (u32, u32),
    pixels: Weak<Pixmap>,
}

impl<K> Default for BackgroundCache<K> {
    /// 새 장면은 이전 장면의 픽셀을 참조하지 않는다.
    fn default() -> Self {
        Self {
            last: Mutex::new(None),
        }
    }
}

impl<K: PartialEq> BackgroundCache<K> {
    /// key와 pm 크기가 반복되면 배경을 복사한다. paint는 이전 픽셀과 무관하게 화면 전체를 그려야 한다.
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

    /// 출력에 덧그린 픽셀이 다음 프레임으로 새지 않고 크기와 키가 바뀌면 다시 그리는지 확인한다.
    #[test]
    fn isolates_pixels_and_invalidates_on_view_or_size_change() {
        let cache = BackgroundCache::default();
        let mut pm = Pixmap::new(3, 2).unwrap();
        for _ in 0..2 {
            cache.draw(&mut pm, 1, |p| p.fill(Color::WHITE));
        }
        pm.fill(Color::BLACK);
        cache.draw(&mut pm, 1, |_| panic!("정지 화면을 다시 그렸다"));
        assert!(pm.data().iter().all(|&b| b == 255));
        cache.draw(&mut pm, 2, |p| p.fill(Color::BLACK));
        assert_eq!(pm.data()[0], 0);
        cache.draw(&mut pm, 2, |p| p.fill(Color::BLACK));
        let mut resized = Pixmap::new(2, 3).unwrap();
        cache.draw(&mut resized, 2, |p| p.fill(Color::WHITE));
        assert_eq!(resized.data()[0], 255);
    }

    /// 병렬 호출의 완료 순서가 바뀌어도 각 키에 맞는 배경을 돌려주는지 확인한다.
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
