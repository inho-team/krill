//! Conversion from pixel bounds to terminal grid sizes.

/// Smallest grid the terminal is ever resized to, as `(cols, rows)`.
pub const MIN_GRID: (u16, u16) = (2, 1);

/// Returns how many whole cells fit, as `(cols, rows)`.
///
/// Sizes below [`MIN_GRID`], including zero or invalid cell sizes, clamp to it.
#[must_use]
pub fn grid_size(width: f32, height: f32, cell_w: f32, cell_h: f32) -> (u16, u16) {
    (
        cells(width, cell_w).max(MIN_GRID.0),
        cells(height, cell_h).max(MIN_GRID.1),
    )
}

/// Largest factor a wide glyph is enlarged by to fill its two cells.
///
/// Fallback CJK fonts draw a syllable narrower than two monospace cells.
/// Enlarging past this would make the glyph visibly taller than the text
/// around it, so the rest of the gap is split evenly on both sides.
pub const MAX_WIDE_SCALE: f32 = 1.3;

/// Returns the font scale that widens a glyph of `measured` width toward a
/// slot of `slot` width.
///
/// The scale is at least 1 and at most [`MAX_WIDE_SCALE`]; a glyph already as
/// wide as the slot, or an invalid width, keeps scale 1.
#[must_use]
pub fn wide_scale(measured: f32, slot: f32) -> f32 {
    if !measured.is_finite() || !slot.is_finite() || measured <= 0.0 || measured >= slot {
        return 1.0;
    }
    (slot / measured).min(MAX_WIDE_SCALE)
}

/// Returns the left offset that centers content of `width` in `slot`, or 0
/// when it does not fit.
#[must_use]
pub fn centered(slot: f32, width: f32) -> f32 {
    if !slot.is_finite() || !width.is_finite() {
        return 0.0;
    }
    ((slot - width) / 2.0).max(0.0)
}

#[expect(
    clippy::cast_possible_truncation,
    clippy::cast_sign_loss,
    reason = "the value is floored, non-negative and clamped to u16 first"
)]
fn cells(length: f32, cell: f32) -> u16 {
    if cell.is_nan() || cell <= 0.0 || !length.is_finite() {
        return 0;
    }
    (length / cell).floor().clamp(0.0, f32::from(u16::MAX)) as u16
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grid_size_floors_cells() {
        assert_eq!(grid_size(805.0, 410.0, 8.0, 20.0), (100, 20));
    }

    #[test]
    fn tiny_bounds_clamp_to_minimum() {
        assert_eq!(grid_size(1.0, 1.0, 8.0, 20.0), (2, 1));
        assert_eq!(grid_size(0.0, 0.0, 0.0, 0.0), (2, 1));
        assert_eq!(grid_size(f32::NAN, -5.0, 8.0, f32::NAN), (2, 1));
    }

    #[test]
    fn narrow_wide_glyph_fills_its_slot() {
        assert!((wide_scale(12.0, 15.0) - 1.25).abs() < 1e-6);
    }

    #[test]
    fn very_narrow_glyph_is_capped() {
        assert!((wide_scale(10.0, 16.0) - MAX_WIDE_SCALE).abs() < 1e-6);
        assert!((centered(16.0, 13.0) - 1.5).abs() < 1e-6);
    }

    #[test]
    fn full_or_invalid_glyph_is_unchanged() {
        assert!((wide_scale(16.0, 15.0) - 1.0).abs() < 1e-6);
        assert!((wide_scale(0.0, 15.0) - 1.0).abs() < 1e-6);
        assert!((wide_scale(f32::NAN, 15.0) - 1.0).abs() < 1e-6);
        assert!(centered(10.0, 12.0).abs() < 1e-6);
        assert!(centered(f32::NAN, 12.0).abs() < 1e-6);
    }

    #[test]
    fn huge_bounds_clamp_to_u16() {
        assert_eq!(grid_size(1.0e9, 1.0e9, 1.0, 1.0), (u16::MAX, u16::MAX));
    }
}
