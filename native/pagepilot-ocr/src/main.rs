//! Isolated CPU OCR worker. stdin is a bounded batch of RGB frames, never a file path.
//! One ONNX session pair per active page lane; batches are returned in input order.
mod vision;
use ort::{session::Session, value::Tensor};
use serde_json::{json, Value};
use std::{
    error::Error,
    io::{self, Read, Write},
    path::Path,
    thread,
};
use vision::{Frame, Line};
type Result<T> = std::result::Result<T, Box<dyn Error + Send + Sync>>;
const MAX_LANES: usize = 4;

struct Engine {
    det: Session,
    rec: Session,
    alphabet: Vec<String>,
}
fn session(path: &Path, threads: usize) -> Result<Session> {
    Ok(Session::builder()?
        .with_intra_threads(threads)
        .map_err(|e| e.to_string())?
        .with_inter_threads(1)
        .map_err(|e| e.to_string())?
        .with_intra_op_spinning(false)
        .map_err(|e| e.to_string())?
        .with_inter_op_spinning(false)
        .map_err(|e| e.to_string())?
        .with_memory_pattern(false)
        .map_err(|e| e.to_string())?
        .commit_from_file(path)?)
}
impl Engine {
    fn load(folder: &Path, threads: usize) -> Result<Self> {
        let det = session(&folder.join("det.onnx"), threads)?;
        let rec = session(&folder.join("rec.onnx"), threads)?;
        let chars = rec
            .metadata()?
            .custom("character")
            .ok_or("missing alphabet")?;
        let alphabet = std::iter::once("")
            .chain(chars.split('\n'))
            .chain(std::iter::once(" "))
            .map(String::from)
            .collect();
        Ok(Self { det, rec, alphabet })
    }
    fn detect(&mut self, img: &Frame) -> Result<Vec<Line>> {
        let (w, h, buf) = img.det_input();
        let outputs = self
            .det
            .run(ort::inputs![Tensor::from_array(([1, 3, h, w], buf))?])?;
        let (shape, mask) = outputs[0].try_extract_tensor::<f32>()?;
        if shape.len() != 4 || shape[0] != 1 || shape[1] != 1 || mask.len() != w * h {
            return Err("det shape".into());
        }
        vision::lines(mask, w, h, img)
    }
    fn recognize(&mut self, img: &Frame, lines: &mut [Line]) -> Result<()> {
        // Group by width to avoid padding short labels to the longest paragraph.
        lines.sort_by_key(Line::pixels);
        let mut i = 0;
        while i < lines.len() {
            let base = lines[i].pixels();
            let mut j = i + 1;
            while j < lines.len()
                && j - i < 8
                && lines[j].pixels() <= base * 3 / 2 + 32
                && (j + 1 - i) * lines[j].pixels() <= 2304
            {
                j += 1;
            }
            let width = lines[j - 1].pixels().next_multiple_of(32);
            let images = &mut lines[i..j];
            let mut buf = vec![0.; images.len() * 3 * 48 * width];
            for (line, tensor) in images.iter().zip(buf.chunks_exact_mut(3 * 48 * width)) {
                img.crop(line, width, tensor);
            }
            let outputs = self.rec.run(ort::inputs![Tensor::from_array((
                [images.len(), 3, 48, width],
                buf
            ))?])?;
            let (shape, data) = outputs[0].try_extract_tensor::<f32>()?;
            let n = self.alphabet.len();
            if shape.len() != 3
                || shape[0] as usize != images.len()
                || shape[2] as usize != n
                || shape[1] < 1
            {
                return Err("rec shape".into());
            }
            for (line, rows) in images
                .iter_mut()
                .zip(data.chunks_exact(shape[1] as usize * n))
            {
                // CTC blank is zero. A blank between two equal characters preserves both.
                let (mut prev, mut sum, mut count) = (0, 0., 0usize);
                line.weakest = 1.;
                for row in rows.chunks_exact(n) {
                    let (mut idx, mut val) = (0, row[0]);
                    for (k, &v) in row.iter().enumerate().skip(1) {
                        if v > val {
                            idx = k;
                            val = v;
                        }
                    }
                    if idx != 0 && idx != prev {
                        line.text.push_str(&self.alphabet[idx]);
                        // Spacing between Chinese and Latin tokens varies even in clean scans.
                        if !self.alphabet[idx].trim().is_empty() {
                            sum += val;
                            if self.alphabet[idx].chars().any(char::is_alphanumeric) {
                                line.weakest = line.weakest.min(val);
                            }
                            count += 1;
                        }
                    }
                    prev = idx;
                }
                line.score = sum / count.max(1) as f32;
            }
            i = j;
        }
        Ok(())
    }
    fn page(&mut self, img: &Frame) -> Result<Value> {
        let mut lines = self.detect(img)?;
        self.recognize(img, &mut lines)?;
        let total = lines.len();
        let crop = img.review_crop(&lines);
        let mut low = lines.iter().filter(|l| l.uncertain()).count();
        lines.retain(|l| l.score >= 0.45 && !l.text.trim().is_empty());
        if lines.is_empty() {
            low = total.max(1);
        }
        let score = lines.iter().map(|l| l.score).sum::<f32>() / lines.len().max(1) as f32;
        let text = vision::reading_order(&mut lines);
        // Compact geometry stays in the local worker. Layout reconstruction
        // does not require sending coordinates or images to a model.
        let boxes: Vec<_> = lines
            .iter()
            .map(|l| {
                (
                    l.bounds(img),
                    (l.score * 1000.).round() as u32,
                    l.text.trim(),
                )
            })
            .collect();
        if text.len() > 512 * 1024 {
            return Err("text limit".into());
        }
        Ok(
            json!({"text":text, "score":(score*1000.).round()/1000., "lines":lines.len(),
            "low":low,"region":crop,"boxes":boxes,"rejected":total-lines.len()}),
        )
    }
}

fn number(input: &mut impl Read) -> io::Result<usize> {
    let mut b = [0; 4];
    input.read_exact(&mut b)?;
    Ok(u32::from_le_bytes(b) as usize)
}
fn main() -> Result<()> {
    let exe = std::env::current_exe()?;
    let folder = exe.parent().ok_or("runtime")?;
    ort::init_from(folder.join("onnxruntime.dll"))?
        .with_name("PagePilot")
        .with_telemetry(false)
        .commit();
    let mut engines: Vec<Option<Engine>> = (0..MAX_LANES).map(|_| None).collect();
    let mut input = io::stdin().lock();
    let mut output = io::stdout().lock();
    while let Ok(n) = number(&mut input) {
        let threads = number(&mut input)?;
        if !(1..=MAX_LANES).contains(&n) || !(1..=2).contains(&threads) {
            return Err("batch".into());
        }
        let mut frames = Vec::with_capacity(n);
        for _ in 0..n {
            let (w, h) = (number(&mut input)?, number(&mut input)?);
            if !(1..=3200).contains(&w) || !(1..=3200).contains(&h) || w * h > 5_500_000 {
                return Err("size".into());
            }
            let mut rgb = vec![0; w * h * 3];
            input.read_exact(&mut rgb)?;
            frames.push(Frame { rgb, w, h });
        }
        let replies = thread::scope(|scope| {
            let jobs: Vec<_> = engines
                .iter_mut()
                .zip(&frames)
                .map(|(slot, frame)| {
                    scope.spawn(move || -> Result<Value> {
                        if slot.is_none() {
                            *slot = Some(Engine::load(folder, threads)?);
                        }
                        slot.as_mut().ok_or("session")?.page(frame)
                    })
                })
                .collect();
            jobs.into_iter()
                .map(|h| match h.join() {
                    Ok(Ok(v)) => v,
                    _ => json!({"error":"OCR_FAILED"}),
                })
                .collect::<Vec<_>>()
        });
        serde_json::to_writer(&mut output, &replies)?;
        output.write_all(b"\n")?;
        output.flush()?;
    }
    Ok(())
}
