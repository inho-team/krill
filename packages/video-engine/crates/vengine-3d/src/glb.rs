use std::{collections::HashMap, path::Path};

/// 읽은 GLB와 그 재질의 텍스처 번호. 부품과 단계가 같은 파일을 여러 번 쓴다.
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

// GLB 좌표는 미터, Y축 위쪽이다. CAD 장면에서는 mm, Z축 위쪽을 쓴다.
fn open(path: &Path) -> Result<gltf::Gltf, String> {
    if path.metadata().map_err(|e| e.to_string())?.len() > 256 * 1024 * 1024 {
        return Err("GLB는 256MiB 이하만 지원합니다".into());
    }
    let file = gltf::Gltf::open(path).map_err(|e| e.to_string())?;
    let bytes = file.blob.as_deref().ok_or("GLB의 내장 버퍼가 없습니다")?;
    if file.buffers().len() != 1
        || file
            .buffers()
            .any(|b| !matches!(b.source(), gltf::buffer::Source::Bin) || b.length() > bytes.len())
    {
        return Err("GLB 내장 버퍼 하나만 지원합니다".into());
    }
    for view in file.views() {
        if view.offset().saturating_add(view.length()) > bytes.len() {
            return Err("GLB 버퍼 범위 오류".into());
        }
    }
    for a in file.accessors() {
        let view = a.view().ok_or("GLB의 sparse 접근자는 지원하지 않습니다")?;
        let stride = view.stride().unwrap_or(a.size());
        let end = a
            .offset()
            .saturating_add(stride.saturating_mul(a.count().saturating_sub(1)))
            .saturating_add(a.size());
        if a.sparse().is_some() || a.count() == 0 || stride < a.size() || end > view.length() {
            return Err("GLB 접근자 범위 또는 형식 오류".into());
        }
    }
    Ok(file)
}
