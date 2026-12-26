use std::{collections::HashMap, path::Path};

/// A loaded GLB and the texture numbers of its materials. Parts and stages use the same file many times.
pub struct Source {
    pub file: gltf::Gltf,
    pub materials: HashMap<Option<usize>, (u32, u32)>,
}
impl Source {
    pub fn open(path: &Path) -> Result<Self, String> {
        Ok(Self {
            file: open(path)?,
            materials: HashMap::new(),
        })
    }
}

// GLB coordinates are in meters with Y up. CAD scenes use mm with Z up.
fn open(path: &Path) -> Result<gltf::Gltf, String> {
    if path.metadata().map_err(|e| e.to_string())?.len() > 256 * 1024 * 1024 {
        return Err("only GLB files up to 256MiB are supported".into());
    }
    let file = gltf::Gltf::open(path).map_err(|e| e.to_string())?;
    let bytes = file
        .blob
        .as_deref()
        .ok_or("the GLB has no embedded buffer")?;
    if file.buffers().len() != 1
        || file
            .buffers()
            .any(|b| !matches!(b.source(), gltf::buffer::Source::Bin) || b.length() > bytes.len())
    {
        return Err("only a single embedded GLB buffer is supported".into());
    }
    for view in file.views() {
        if view.offset().saturating_add(view.length()) > bytes.len() {
            return Err("GLB buffer range error".into());
        }
    }
    for a in file.accessors() {
        let view = a.view().ok_or("sparse GLB accessors are not supported")?;
        let stride = view.stride().unwrap_or(a.size());
        let end = a
            .offset()
            .saturating_add(stride.saturating_mul(a.count().saturating_sub(1)))
            .saturating_add(a.size());
        if a.sparse().is_some() || a.count() == 0 || stride < a.size() || end > view.length() {
            return Err("GLB accessor range or format error".into());
        }
    }
    Ok(file)
}
