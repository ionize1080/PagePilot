use crate::Result;
pub struct Frame {
    pub rgb: Vec<u8>,
    pub w: usize,
    pub h: usize,
}
#[derive(Default, Debug)]
pub struct Line {
    x: f32,
    y: f32,
    w: f32,
    h: f32,
    slope: f32,
    pub score: f32,
    pub weakest: f32,
    pub text: String,
}
impl Line {
    pub fn uncertain(&self) -> bool {
        self.score < 0.86
            || self.weakest < 0.49
            || self.text.split_whitespace().any(|s| {
                s.starts_with('0')
                    && s.chars()
                        .skip(1)
                        .take_while(char::is_ascii_lowercase)
                        .count()
                        > 1
            })
    }
    pub fn bounds(&self, img: &Frame) -> [u32; 4] {
        let a = 10000. / img.w as f32;
        let b = 10000. / img.h as f32;
        [
            (self.x - self.w / 2.) * a,
            (self.y - self.h / 2.) * b,
            (self.x + self.w / 2.) * a,
            (self.y + self.h / 2.) * b,
        ]
        .map(|v| v.clamp(0., 10000.).round() as u32)
    }
    pub fn pixels(&self) -> usize {
        ((48. * self.w / self.h).round() as usize).clamp(16, 1536)
    }
}
impl Frame {
    #[inline(always)]
    fn sample(&self, x: f32, y: f32) -> [f32; 3] {
        let x = x.clamp(0., (self.w - 1) as f32);
        let y = y.clamp(0., (self.h - 1) as f32);
        let (i, j) = (x as usize, y as usize);
        let (fx, fy) = (x - i as f32, y - j as f32);
        let a = 3 * (j * self.w + i);
        let b = if i + 1 < self.w { a + 3 } else { a };
        let dy = if j + 1 < self.h { 3 * self.w } else { 0 };
        let mut out = [0.; 3];
        for (c, v) in out.iter_mut().enumerate() {
            let l = self.rgb[a + c] as f32 * (1. - fx) + self.rgb[b + c] as f32 * fx;
            let r = self.rgb[a + c + dy] as f32 * (1. - fx) + self.rgb[b + c + dy] as f32 * fx;
            *v = l * (1. - fy) + r * fy;
        }
        out
    }
    pub fn review_crop(&self, lines: &[Line]) -> Option<[u32; 4]> {
        let (mut x0, mut y0, mut x1, mut y1) = (1f32, 1f32, 0f32, 0f32);
        for l in lines.iter().filter(|l| l.uncertain()) {
            let pad = (l.h * 0.8).max(14.);
            let dy = l.h * 0.5 + pad + l.w * l.slope.abs() * 0.5;
            x0 = x0.min((l.x - l.w * 0.5 - pad) / self.w as f32);
            x1 = x1.max((l.x + l.w * 0.5 + pad) / self.w as f32);
            y0 = y0.min((l.y - dy) / self.h as f32);
            y1 = y1.max((l.y + dy) / self.h as f32);
        }
        (x0 < x1 && y0 < y1)
            .then(|| [x0, y0, x1, y1].map(|x| (1000. * x.clamp(0., 1.)).round() as u32))
    }
    pub fn det_input(&self) -> (usize, usize, Vec<f32>) {
        let scale = (1120. / self.w.max(self.h) as f32).min(1.45);
        let aligned = |v| ((v as f32 * scale / 32.).round() as usize).clamp(1, 35) * 32;
        let (w, h) = (aligned(self.w), aligned(self.h));
        let (dx, dy) = (self.w as f32 / w as f32, self.h as f32 / h as f32);
        let n = w * h;
        let mut buf = vec![0.; n * 3];
        for y in 0..h {
            for x in 0..w {
                let [r, g, b] =
                    self.sample((x as f32 + 0.5) * dx - 0.5, (y as f32 + 0.5) * dy - 0.5);
                let k = y * w + x;
                buf[k] = (b / 255. - 0.485) / 0.229;
                buf[k + n] = (g / 255. - 0.456) / 0.224;
                buf[k + 2 * n] = (r / 255. - 0.406) / 0.225;
            }
        }
        (w, h, buf)
    }
    pub fn crop(&self, l: &Line, width: usize, buf: &mut [f32]) {
        let size = l.pixels();
        let n = 48 * width;
        for y in 0..48 {
            let dy = ((y as f32 + 0.5) / 48. - 0.5) * l.h;
            for x in 0..size {
                let dx = ((x as f32 + 0.5) / size as f32 - 0.5) * l.w;
                let [r, g, b] = self.sample(l.x + dx - l.slope * dy, l.y + dy + l.slope * dx);
                let i = y * width + x;
                buf[i] = b / 127.5 - 1.;
                buf[i + n] = g / 127.5 - 1.;
                buf[i + 2 * n] = r / 127.5 - 1.;
            }
        }
    }
}

// Connected components of the DB probability map. Fit each baseline, then
// expand in its own coordinate frame. No OpenCV, geometry DLL or disk crops.
pub fn lines(mask: &[f32], w: usize, h: usize, img: &Frame) -> Result<Vec<Line>> {
    let mut seen: Vec<bool> = mask.iter().map(|v| *v < 0.22).collect();
    let mut region = Vec::<usize>::new();
    let mut result = Vec::new();
    let (sx, sy) = (img.w as f32 / w as f32, img.h as f32 / h as f32);
    for k in 0..seen.len() {
        if seen[k] {
            continue;
        }
        seen[k] = true;
        region.clear();
        region.push(k);
        let (mut x, mut y, mut xx, mut xy, mut yy, mut score) =
            (0f64, 0f64, 0f64, 0f64, 0f64, 0f32);
        let mut cur = 0;
        while cur < region.len() {
            let p = region[cur];
            cur += 1;
            let (i, j) = (p % w, p / w);
            let (u, v) = (i as f64, j as f64);
            x += u;
            y += v;
            xx += u * u;
            xy += u * v;
            yy += v * v;
            score += mask[p];
            for row in j.saturating_sub(1)..=(j + 1).min(h - 1) {
                for col in i.saturating_sub(1)..=(i + 1).min(w - 1) {
                    let nb = row * w + col;
                    if !seen[nb] {
                        seen[nb] = true;
                        region.push(nb);
                    }
                }
            }
        }
        if cur < 10 || score < 0.42 * cur as f32 {
            continue;
        }
        let count = cur as f64;
        let vx = xx - x * x / count;
        let vy = yy - y * y / count;
        let mut slope = if vx > vy * 3. {
            ((xy - x * y / count) / vx.max(1.)) as f32
        } else {
            0.
        };
        if slope.abs() > 0.32 || slope.abs() < 0.009 {
            slope = 0.;
        }
        let (cx, cy) = ((x / count) as f32, (y / count) as f32);
        let (mut left, mut top, mut right, mut bottom) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
        for &p in &region {
            let u = (p % w) as f32 - cx;
            let v = (p / w) as f32 - cy;
            let (a, b) = (u + slope * v, v - slope * u);
            left = left.min(a);
            right = right.max(a);
            top = top.min(b);
            bottom = bottom.max(b);
        }
        let (width, height) = (right - left + 1., bottom - top + 1.);
        if width < 3. || height < 3. {
            continue;
        }
        let pad = width * height * 0.72 / (width + height);
        let (mx, my) = ((left + right) / 2., (top + bottom) / 2.);
        result.push(Line {
            x: (cx + mx - slope * my + 0.5) * sx - 0.5,
            y: (cy + my + slope * mx + 0.5) * sy - 0.5,
            w: (width + 2. * pad) * sx,
            h: (height + 2. * pad) * sy,
            slope: slope * sy / sx,
            ..Line::default()
        });
        if result.len() > 640 {
            return Err("dense page".into());
        }
    }
    Ok(result)
}

pub fn reading_order(lines: &mut [Line]) -> String {
    lines.sort_by(|a, b| a.y.total_cmp(&b.y));
    let mut out = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let mut end = i + 1;
        while end < lines.len() && (lines[end].y - lines[i].y) < lines[end].h.min(lines[i].h) * 0.45
        {
            end += 1;
        }
        lines[i..end].sort_by(|a, b| a.x.total_cmp(&b.x));
        out.push(
            lines[i..end]
                .iter()
                .map(|l| l.text.trim())
                .collect::<Vec<_>>()
                .join("\t"),
        );
        i = end;
    }
    out.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn order() {
        let mut v = [(24., 13., "b"), (6., 12., "a"), (4., 44., "c")].map(|(x, y, t)| Line {
            x,
            y,
            h: 10.,
            text: t.into(),
            ..Line::default()
        });
        assert_eq!(reading_order(&mut v), "a\tb\nc");
    }
    #[test]
    fn bounded_detection() {
        let frame = Frame {
            rgb: vec![0; 320 * 160 * 3],
            w: 320,
            h: 160,
        };
        let mut mask = vec![0.; 32 * 16];
        for y in 3..9 {
            for x in 6..24 {
                mask[y * 32 + x] = 0.96;
            }
        }
        let found = lines(&mask, 32, 16, &frame).unwrap();
        assert_eq!(found.len(), 1);
        assert!(found[0].w > 180. && found[0].h > 60.);
    }
}
