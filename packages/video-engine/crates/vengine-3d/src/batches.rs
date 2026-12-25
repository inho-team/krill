use crate::mesh::Vertex;
use std::ops::Range;
pub struct Batch {
    pub vertices: Range<u32>,
    pub instances: Range<u32>,
}

// 같은 형상과 재질을 가진 부품은 그림자와 색상 패스에서 같은 정점 범위를 공유한다.
pub fn pack(mesh: &crate::mesh::Mesh) -> (Vec<Vertex>, Vec<u32>, Vec<Batch>) {
    let mut packed: Vec<Vertex> = Vec::new();
    let mut groups: Vec<(Range<u32>, Vec<u32>)> = Vec::new();
    for part in mesh.chunk_by(|a, b| a.part == b.part) {
        if let Some((_, ids)) =
            groups.iter_mut().find(|(r, _)| {
                !mesh.rigs.iter().any(|obj| {
                    obj.part == part[0].part || obj.part == packed[r.start as usize].part
                }) && r.len() == part.len()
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
            })
        {
            ids.push(part[0].part);
        } else {
            let start = packed.len() as u32;
            packed.extend_from_slice(part);
            groups.push((start..packed.len() as u32, vec![part[0].part]));
        }
    }
    let mut instances = Vec::new();
    let batches = groups
        .into_iter()
        .map(|(vertices, ids)| {
            let first = instances.len() as u32;
            instances.extend(ids);
            Batch {
                vertices,
                instances: first..instances.len() as u32,
            }
        })
        .collect();
    (packed, instances, batches)
}
