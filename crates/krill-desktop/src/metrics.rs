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
    fn huge_bounds_clamp_to_u16() {
        assert_eq!(grid_size(1.0e9, 1.0e9, 1.0, 1.0), (u16::MAX, u16::MAX));
    }
}
