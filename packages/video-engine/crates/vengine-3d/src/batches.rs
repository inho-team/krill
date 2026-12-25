use crate::mesh::Vertex;
use glam::Vec3;
use std::ops::Range;
pub struct Batch {
    pub vertices: Range<u32>,
    pub instances: Range<u32>,
    /// 첫 부품과 그 노드 순번. 단계가 있거나 비치는 부품은 다른 부품과 묶지 않는다.
    pub part: u32,
    pub node: usize,
    /// 부품 좌표에서 본 형상의 중심
    pub center: Vec3,
}

// 같은 형상과 재질을 가진 부품은 그림자와 색상 패스에서 같은 정점 범위를 공유한다.
// alone은 부품을 따로 그려야 하는지 알린다.
pub fn pack(
    mesh: &crate::mesh::Mesh,
    alone: impl Fn(u32) -> bool,
) -> (Vec<Vertex>, Vec<u32>, Vec<Batch>) {
    let mut packed: Vec<Vertex> = Vec::new();
    let mut groups: Vec<(Range<u32>, Vec<u32>, usize)> = Vec::new();
    for piece in &mesh.pieces {
        let part = &mesh[piece.range.clone()];
        if let Some((_, ids, _)) = groups.iter_mut().find(|(r, ids, _)| {
            !alone(piece.part)
                && !alone(ids[0])
                && !mesh.rigs.iter().any(|obj| {
                    obj.part == part[0].part || obj.part == packed[r.start as usize].part
                })
                && r.len() == part.len()
                && packed[r.start as usize..r.end as usize]
                    .iter()
                    .zip(part)
                    .all(|(a, b): (&Vertex, &Vertex)| {
                        a.map == b.map
                            && a.uv == b.uv
                            && a.pos == b.pos
                            && a.normal == b.normal
                            && a.color == b.color
                            && a.material == b.material
                    })
        }) {
            ids.push(part[0].part);
        } else {
            let start = packed.len() as u32;
            packed.extend_from_slice(part);
            groups.push((start..packed.len() as u32, vec![part[0].part], piece.node));
        }
    }
    let mut instances = Vec::new();
    let batches = groups
        .into_iter()
        .map(|(vertices, ids, node)| {
            let first = instances.len() as u32;
            let part = ids[0];
            let (lo, hi) = packed[vertices.start as usize..vertices.end as usize]
                .iter()
                .fold((Vec3::INFINITY, Vec3::NEG_INFINITY), |(lo, hi), v| {
                    (lo.min(v.pos.into()), hi.max(v.pos.into()))
                });
            instances.extend(ids);
            Batch {
                vertices,
                instances: first..instances.len() as u32,
                part,
                node,
                center: (lo + hi) * 0.5,
            }
        })
        .collect();
    (packed, instances, batches)
}
