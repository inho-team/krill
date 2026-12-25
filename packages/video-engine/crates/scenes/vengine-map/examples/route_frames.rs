use std::{collections::BTreeMap, io};
use vengine_map::route_motion::Route;
#[derive(serde::Deserialize)]
struct Input {
    path: Vec<[f64; 2]>,
    progress: Vec<f64>,
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let inputs: BTreeMap<String, Input> = serde_json::from_reader(io::stdin().lock())?;
    let mut out = BTreeMap::new();
    for (name, input) in inputs {
        let r = Route::new(&input.path)?;
        out.insert(
            name,
            input
                .progress
                .into_iter()
                .map(|v| r.sample(v))
                .collect::<Vec<_>>(),
        );
    }
    serde_json::to_writer(io::stdout().lock(), &out)?;
    Ok(())
}
