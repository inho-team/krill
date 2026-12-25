use crate::config::{Config, rgb};
use std::{collections::hash_map::Entry, path::Path};

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
pub struct Vertex {
    pub pos: [f32; 3],
    pub normal: [f32; 3],
    pub color: [f32; 3],
    pub material: [f32; 2],
    pub uv: [f32; 2],
    pub map: u32,
    pub part: u32,
}
/// 한 번에 그리는 정점 범위. 부품은 단계(노드)마다 하나를 갖는다.
pub struct Piece {
    pub range: std::ops::Range<usize>,
    pub part: u32,
    /// `Part::nodes`의 순번
    pub node: usize,
}
pub struct Mesh {
    pub pieces: Vec<Piece>,
    pub maps: Vec<crate::texture::Maps>,
    pub vertices: Vec<Vertex>,
    pub rigs: Vec<crate::rig::Animated>,
}
impl std::ops::Deref for Mesh {
    type Target = [Vertex];
    fn deref(&self) -> &[Vertex] {
        &self.vertices
    }
}
/// 설정 cfg와 상대 경로의 기준 폴더 base로 3D 메시를 만든다.
pub fn build(cfg: &Config, base: &Path) -> Result<Mesh, String> {
    let mut maps = vec![crate::texture::Maps::default()];
    let mut rigs = Vec::new();
    let mut vertices: Vec<Vertex> = Vec::new();
    let mut pieces: Vec<Piece> = Vec::new();
    let mut files = std::collections::HashMap::new();
    for (i, p) in cfg.parts.iter().enumerate() {
        let who = |e: String| format!("parts[{i}] {}: {e}", p.file);
        for (n, node) in p.nodes().into_iter().enumerate() {
            let first = vertices.len();
            let same = pieces.iter().find(|piece| {
                let q = &cfg.parts[piece.part as usize];
                p.rig.is_none()
                    && q.rig.is_none()
                    && p.file == q.file
                    && node == q.nodes()[piece.node]
                    && p.color == q.color
                    && p.metallic == q.metallic
                    && p.roughness == q.roughness
            });
            if let Some(range) = same.map(|piece| piece.range.clone()) {
                if first + range.len() > 3_000_000 {
                    return Err("삼각형이 총 100만 개를 넘습니다".into());
                }
                vertices.extend_from_within(range);
                for v in &mut vertices[first..] {
                    v.part = i as u32;
                }
            } else {
                let source = match files.entry(&p.file) {
                    Entry::Occupied(e) => e.into_mut(),
                    Entry::Vacant(e) => {
                        e.insert(crate::glb::Source::open(&base.join(&p.file)).map_err(who)?)
                    }
                };
                let opts = p.rig.clone().unwrap_or_default();
                let rig = crate::rig::Rig::load(source, &opts, node, 3_000_000 - first, &mut maps)
                    .map_err(who)?;
                let mut obj = crate::rig::Animated {
                    range: first..first,
                    rig: std::sync::Arc::new(rig),
                    part: i as u32,
                    color: p.color.as_deref().map(rgb).transpose()?,
                    material: [p.metallic, p.roughness],
                };
                vertices.extend(obj.sample(0.).map_err(who)?);
                if vertices.len() == first {
                    return Err(who("표시할 메시가 없습니다".into()));
                }
                obj.range.end = vertices.len();
                if p.rig.is_some() {
                    rigs.push(obj);
                }
            }
            pieces.push(Piece {
                range: first..vertices.len(),
                part: i as u32,
                node: n,
            });
        }
    }
    Ok(Mesh {
        pieces,
        vertices,
        rigs,
        maps,
    })
}
