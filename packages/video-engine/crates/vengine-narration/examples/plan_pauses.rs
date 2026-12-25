use vengine_narration::pause_map::{Gap, Plan};
#[derive(serde::Deserialize)]
struct Spec {
    frames: u32,
    keep: u32,
    limit: u32,
    gaps: Vec<Gap>,
    protected: Vec<Gap>,
}
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let s: Spec = serde_json::from_reader(std::io::stdin().lock())?;
    let plan = Plan::new(&s.gaps, &s.protected, s.frames, s.keep, s.limit)?;
    serde_json::to_writer(
        std::io::stdout().lock(),
        &serde_json::json!({"cuts":plan.cuts(),"frames":plan.map(s.frames)}),
    )?;
    Ok(())
}
