use tiny_skia::*;
use vengine_core::{
    draw::{parse_hex, solid_paint},
    grade::Grade,
};

enum PaintMode {
    Fill,
    Stroke(f32),
}

/// Saves a coffee illustration to the PNG path given as the first command-line argument.
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let mut canvas = Pixmap::new(1600, 2000).ok_or("failed to create the canvas")?;
    let transform = Transform::from_scale(3.2, 3.2);
    let mut draw = |color: &str,
                    commands: &str,
                    mode: PaintMode|
     -> Result<(), Box<dyn std::error::Error>> {
        let mut builder = PathBuilder::new();
        let mut tokens = commands.split_whitespace();
        while let Some(command) = tokens.next() {
            let mut coordinate = || -> Result<f32, Box<dyn std::error::Error>> {
                Ok(tokens.next().ok_or("not enough coordinates")?.parse()?)
            };
            match command {
                "M" => builder.move_to(coordinate()?, coordinate()?),
                "L" => builder.line_to(coordinate()?, coordinate()?),
                "C" => builder.cubic_to(
                    coordinate()?,
                    coordinate()?,
                    coordinate()?,
                    coordinate()?,
                    coordinate()?,
                    coordinate()?,
                ),
                "Q" => builder.quad_to(coordinate()?, coordinate()?, coordinate()?, coordinate()?),
                "E" => builder.push_oval(
                    Rect::from_xywh(coordinate()?, coordinate()?, coordinate()?, coordinate()?)
                        .ok_or("invalid ellipse size")?,
                ),
                "Z" => builder.close(),
                _ => return Err(format!("unknown command: {command}").into()),
            }
        }
        let path = builder.finish().ok_or("empty path")?;
        let paint = solid_paint(parse_hex(&format!("#{color}")).ok_or("invalid color")?);
        match mode {
            PaintMode::Fill => canvas.fill_path(&path, &paint, FillRule::Winding, transform, None),
            PaintMode::Stroke(width) => canvas.stroke_path(
                &path,
                &paint,
                &Stroke {
                    width,
                    line_cap: LineCap::Round,
                    line_join: LineJoin::Round,
                    ..Default::default()
                },
                transform,
                None,
            ),
        }
        Ok(())
    };
    macro_rules! paint_shape {
        ($color:expr,$commands:expr) => {
            draw($color, $commands, PaintMode::Fill)?
        };
        ($color:expr,$commands:expr,$width:expr) => {
            draw($color, $commands, PaintMode::Stroke($width))?
        };
    }
    let ink = "202030";
    let hair = "292638";
    let skin = "ffbc91";
    let rose = "dc7864";
    let light = "ffdbab";
    let cream = "fff1cb";

    paint_shape!("e96a49", "M 0 0 L 500 0 L 500 625 L 0 625 Z");
    paint_shape!("ffcc79", "E -85 44 455 455");
    paint_shape!(
        "ffe39b",
        "M 0 301 L 119 301 L 0 309 M 0 323 L 150 318 L 161 327 L 0 327"
    );

    paint_shape!(
        ink,
        "M 157 112 C 195 25 338 25 383 139 C 414 220 367 263 420 332 Q 404 327 396 318 Q 400 332 411 342 C 339 380 177 392 113 336 Q 126 328 129 304 Q 116 323 102 324 C 149 262 95 166 157 112"
    );
    paint_shape!(
        hair,
        "M 132 229 C 112 95 208 35 281 57 C 369 66 409 168 382 245 Q 377 166 348 149 L 301 239 L 160 285 Z"
    );
    paint_shape!(
        ink,
        "M 157 118 C 204 5 408 23 399 204 M 376 157 C 419 234 372 284 431 326 M 150 153 C 110 213 153 296 93 334",
        1.4
    );

    paint_shape!(
        rose,
        "M 209 283 Q 232 366 187 383 L 249 443 L 355 373 Q 307 345 321 242 Z"
    );
    paint_shape!(
        skin,
        "M 209 372 Q 275 349 311 288 Q 307 350 343 371 L 256 428 L 195 384"
    );
    paint_shape!("964657", "M 214 344 Q 275 319 301 267 L 213 304");

    paint_shape!(
        skin,
        "M 155 151 Q 164 109 216 101 L 303 123 L 328 226 Q 305 272 268 301 Q 225 334 202 322 Q 182 307 161 275 Q 149 257 153 226 Q 144 200 155 151"
    );
    paint_shape!(
        light,
        "M 153 224 Q 144 195 156 150 L 205 116 L 179 196 L 180 224 Q 161 250 185 286 Q 199 312 217 324 Q 202 326 189 311 Q 149 270 152 248"
    );
    paint_shape!(
        rose,
        "M 158 180 L 174 126 L 230 99 Q 251 153 313 191 L 315 248 L 285 277 Q 307 235 272 174 Q 238 152 223 132 Q 201 166 158 180"
    );
    paint_shape!(
        "f89474",
        "M 220 235 Q 235 218 270 219 Q 286 242 258 246 Q 234 247 220 235 M 153 233 Q 165 225 175 237 L 153 244"
    );

    paint_shape!(
        hair,
        "M 151 190 Q 162 173 186 186 Q 189 191 184 191 Q 161 185 151 190 M 216 187 Q 244 166 273 185 Q 248 178 223 191 Q 216 194 216 187"
    );
    paint_shape!(
        "fff0d2",
        "M 157 210 Q 166 193 185 211 Q 173 218 157 210 M 216 211 Q 238 191 260 204 Q 241 222 216 211"
    );
    paint_shape!(ink, "E 163 202 13 12 E 228 201 16 14");
    paint_shape!(
        ink,
        "M 154 205 Q 160 210 164 204 Q 176 197 186 212 Q 170 202 158 212 Z M 215 212 Q 235 192 255 201 Q 261 203 267 197 Q 262 209 252 206 Q 236 201 215 212"
    );
    paint_shape!(cream, "E 165 205 3.5 3.5 E 231 204 4 4");
    paint_shape!(
        "9f4950",
        "M 221 201 Q 238 190 253 196 M 161 199 Q 172 192 181 201 M 235 218 Q 245 218 251 214",
        0.95
    );
    paint_shape!(
        rose,
        "M 196 208 Q 194 232 180 241 Q 189 250 203 244 L 191 240 Z"
    );
    paint_shape!(light, "M 193 220 L 183 239 L 192 238");
    paint_shape!(
        "9e4248",
        "M 181 242 L 189 246 M 199 245 Q 203 242 206 244",
        1.6
    );
    paint_shape!(
        "c54a4c",
        "M 185 268 Q 196 260 201 263 Q 207 259 215 263 L 230 263 Q 207 280 185 268"
    );
    paint_shape!("f27b69", "M 189 270 Q 210 272 226 266 Q 204 289 189 270");
    paint_shape!("792f42", "M 185 268 Q 209 271 230 262", 1.7);
    paint_shape!(light, "M 201 275 L 210 274", 1.6);
    paint_shape!(rose, "M 198 286 Q 211 284 219 282 Q 209 289 198 286");
    paint_shape!(hair, "E 260 234 2.6 2.6");

    paint_shape!(
        hair,
        "M 131 191 C 137 31 347 23 371 164 L 314 224 Q 297 226 285 259 Q 301 210 274 173 Q 226 140 218 107 Q 200 159 131 191"
    );
    paint_shape!(
        ink,
        "M 222 99 C 235 150 320 145 321 226 Q 296 223 281 266 Q 302 200 262 168 Q 226 139 222 99 M 213 114 Q 192 171 137 188 Q 189 157 213 114"
    );
    paint_shape!(
        "4a3948",
        "M 149 139 Q 173 75 236 70 Q 196 80 173 125 L 186 111 L 164 145 L 169 130 Z M 230 80 Q 302 37 366 147 L 339 123 L 344 137 Q 310 97 269 89 L 305 109 Q 261 86 230 80"
    );
    paint_shape!(
        ink,
        "M 216 96 Q 202 167 138 193 M 217 101 C 226 176 314 168 277 269 M 253 91 Q 357 145 349 225",
        1.3
    );
    paint_shape!(
        skin,
        "M 293 227 C 325 176 351 226 317 251 Q 307 263 295 255"
    );
    paint_shape!(
        rose,
        "M 300 235 C 323 194 337 230 310 246 Q 320 225 300 235"
    );
    paint_shape!(
        "f9ae43",
        "E 299 247 11 11 M 305 256 L 317 280 L 304 297 L 294 279 Z"
    );
    paint_shape!(cream, "E 301 248 5 5 M 305 257 L 304 289 L 295 279 Z");

    let teal = "166363";
    let deep = "103c49";
    let sea = "32857a";
    paint_shape!(
        teal,
        "M 52 625 Q 63 461 113 423 L 190 379 L 213 348 Q 272 372 322 326 L 361 366 Q 459 389 481 478 L 518 625 Z"
    );
    paint_shape!(
        deep,
        "M 204 360 Q 261 394 333 341 L 357 366 Q 302 418 222 409 L 246 422 Q 201 419 180 387 Z M 342 625 Q 330 505 410 428 Q 356 498 368 561 L 405 508 L 380 587 L 439 557 L 408 625 Z M 90 625 L 127 470 L 271 625 Z"
    );
    paint_shape!(
        sea,
        "M 59 579 Q 62 429 181 387 L 199 408 Q 92 427 59 579 M 370 370 Q 453 396 466 460 Q 436 408 370 402 L 313 429 Z"
    );
    for rib_index in 0..14 {
        let fraction = rib_index as f32 / 13.;
        let x = 214. + 107. * fraction;
        let y = 353. + 48. * fraction - 68. * fraction * fraction;
        draw(
            sea,
            &format!(
                "M {x} {y} L {} {}",
                x - 16. + 38. * fraction,
                y + 29. - 11. * fraction
            ),
            PaintMode::Stroke(1.8),
        )?
    }

    paint_shape!(
        cream,
        "M 71 365 C 19 313 104 304 57 245 C 116 301 29 321 71 365 M 94 349 C 77 316 119 309 99 272 C 131 310 87 320 94 349"
    );
    paint_shape!(cream, "M 124 405 C 216 366 185 479 127 462", 13.);
    paint_shape!(
        "dfb388",
        "M 17 387 L 151 386 Q 150 487 113 494 L 59 494 Q 21 482 17 387"
    );
    paint_shape!(cream, "M 17 387 L 114 395 Q 111 485 76 493 Q 21 490 17 387");
    paint_shape!("fff7dc", "E 17 375 134 24");
    paint_shape!("985345", "E 24 379 120 16");
    paint_shape!("512f38", "M 29 391 Q 78 379 139 391 Q 85 399 29 391");

    paint_shape!(
        rose,
        "M 184 519 L 122 493 Q 102 488 92 473 L 89 425 L 128 424 L 147 453 Q 155 441 154 426 Q 154 410 164 415 Q 175 419 176 449 L 207 483 Z"
    );
    paint_shape!(
        skin,
        "M 178 520 L 113 487 L 84 467 Q 78 459 89 457 L 71 447 Q 63 437 78 435 L 66 427 Q 59 418 71 416 Q 79 416 109 427 L 90 414 Q 83 404 96 404 Q 115 408 134 421 L 157 453 Q 160 441 156 427 Q 154 413 164 416 Q 175 422 174 449 L 207 481 Z"
    );
    paint_shape!(
        rose,
        "M 108 427 L 126 436 L 140 454 M 77 435 L 116 451 L 128 466 M 88 457 L 110 465 L 120 477 M 157 453 L 160 464",
        1.8
    );
    paint_shape!(
        light,
        "M 70 420 L 80 423 M 94 408 L 103 412 M 74 440 L 83 444 M 88 461 L 94 464",
        3.4
    );
    paint_shape!(
        deep,
        "M 127 510 L 181 452 L 229 477 L 224 486 Q 297 509 356 625 L 169 625 L 160 550 Z"
    );
    paint_shape!(
        sea,
        "M 129 510 L 180 453 L 224 478 L 162 545 Z M 183 548 L 229 489 Q 296 515 334 597 Q 262 533 225 537 L 242 553 Z"
    );
    paint_shape!(teal, "M 159 550 L 224 499 Q 311 547 343 625 L 196 625 Z");
    for rib_index in 0..9 {
        let x = 135 + rib_index * 5;
        let y = 510 - rib_index * 6;
        draw(
            deep,
            &format!("M {x} {y} L {} {}", x + 26, y + 21),
            PaintMode::Stroke(1.8),
        )?
    }
    let grade: Grade = serde_json::from_str(r#"{"grain":13,"vignette":0.13}"#)?;
    grade.apply_screen(&mut canvas, 0);
    canvas.save_png(
        std::env::args()
            .nth(1)
            .ok_or("a PNG path to save to is required")?,
    )?;
    Ok(())
}
