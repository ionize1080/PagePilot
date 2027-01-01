//! Lazy, in-memory page/paragraph index. Extraction and access checks stay
//! in the workspace bridge. No paths or persisted document data here.
use super::{extract_snippet, find_match_in_line, index::bucket};
use crate::json::{obj, Value};
use std::{cell::RefCell, collections::VecDeque};

const BUCKETS: usize = 4096;
struct Segment {
    key: String,
    rows: Vec<(String, String)>,
    bits: Vec<u64>,
    more: bool,
    bytes: usize,
}
thread_local! {
    static SEGMENTS:RefCell<(String,VecDeque<Segment>)>=RefCell::new((String::new(),VecDeque::new()));
}
impl Segment {
    fn build(key: String, args: &Value) -> Option<Self> {
        let input = args.get("units")?.as_array()?;
        if input.len() > 500 {
            return None;
        }
        let mut bits = vec![0u64; input.len().div_ceil(64) * BUCKETS];
        // The bridge validates the source revision and authenticates the
        // protected block before restore. Never accept an unbounded bitmap.
        let restored = if let Some(saved) = args.get("bitmap") {
            let saved = saved.as_str()?;
            if saved.len() != bits.len() * 16 || !saved.is_ascii() {
                return None;
            }
            for (word, hex) in bits.iter_mut().zip(saved.as_bytes().chunks_exact(16)) {
                *word = u64::from_str_radix(std::str::from_utf8(hex).ok()?, 16).ok()?;
            }
            true
        } else {
            false
        };
        let mut rows = Vec::new();
        let mut bytes = bits.len() * 8;
        for (i, pair) in input.iter().enumerate() {
            let pair = pair.as_array()?;
            let loc = pair.first()?.as_str()?;
            let s = pair.get(1)?.as_str()?;
            bytes += loc.len() + s.len() + 64;
            if bytes > 3 * 1024 * 1024 {
                return None;
            }
            if !restored {
                for gram in s.to_lowercase().as_bytes().windows(3) {
                    bits[i / 64 * BUCKETS + bucket(gram) % BUCKETS] |= 1u64 << (i % 64);
                }
            }
            rows.push((loc.to_owned(), s.to_owned()));
        }
        Some(Self {
            key,
            rows,
            bits,
            more: args.get("more")?.as_bool()?,
            bytes,
        })
    }
    fn query(&self, args: &Value) -> Option<Value> {
        let q = args.get("query")?.as_str()?;
        let case = args.get("case_sensitive")?.as_bool()?;
        let start = args.get("start")?.as_usize()?;
        let limit = args.get("limit")?.as_usize()?.clamp(1, 20);
        if q.is_empty() || q.len() > 800 || start > i64::MAX as usize - 501 {
            return None;
        }
        let lower = q.to_lowercase();
        let mut hits = Vec::new();
        let mut scanned = self.rows.len();
        'blocks: for (block, data) in self.bits.chunks_exact(BUCKETS).enumerate() {
            let mut mask = u64::MAX;
            if !case || q.is_ascii() {
                for gram in lower.as_bytes().windows(3) {
                    mask &= data[bucket(gram) % BUCKETS];
                    if mask == 0 {
                        continue 'blocks;
                    }
                }
            }
            while mask != 0 {
                let i = block * 64 + mask.trailing_zeros() as usize;
                mask &= mask - 1;
                let Some((label, s)) = self.rows.get(i) else {
                    break;
                };
                if let Some(pos) = find_match_in_line(s, q, &lower, case, false) {
                    let (offset, snippet) = extract_snippet(s, pos, q.chars().count());
                    hits.push(obj(vec![
                        ("unit", Value::Int((start + i) as i64)),
                        ("location", Value::Str(label.clone())),
                        ("offset", Value::Int(offset as i64)),
                        ("snippet", Value::Str(snippet)),
                    ]));
                    if hits.len() == limit {
                        scanned = i + 1;
                        break 'blocks;
                    }
                }
            }
        }
        let complete = !self.more && scanned == self.rows.len();
        Some(obj(vec![
            ("hits", Value::Array(hits)),
            ("scanned_units", Value::Int(scanned as i64)),
            ("complete", Value::Bool(complete)),
            (
                "next_start",
                if complete {
                    Value::Null
                } else {
                    Value::Int((start + scanned) as i64)
                },
            ),
        ]))
    }
}
pub fn search(args: &Value) -> Option<Value> {
    let workspace = args.get("workspace_id")?.as_str()?;
    let key = args.get("key")?.as_str()?;
    if workspace.is_empty() || key.len() != 64 {
        return None;
    }
    SEGMENTS.with(|pool| {
        let mut cache = pool.borrow_mut();
        if cache.0 != workspace {
            cache.1.clear();
            cache.0 = workspace.to_owned();
        }
        let entries = &mut cache.1;
        let entry = if let Some(i) = entries.iter().position(|s| s.key == key) {
            entries.remove(i)?
        } else if args.get("units").is_some() {
            Segment::build(key.to_owned(), args)?
        } else {
            return Some(obj(vec![("miss", Value::Bool(true))]));
        };
        entries.push_front(entry);
        while entries.len() > 64
            || entries.iter().map(|s| s.bytes).sum::<usize>() > 12 * 1024 * 1024
        {
            entries.pop_back();
        }
        let current = entries.front()?;
        let mut result = current.query(args)?;
        if args.get("export_bitmap").and_then(Value::as_bool) == Some(true) {
            use std::fmt::Write;
            let mut bits = String::with_capacity(current.bits.len() * 16);
            for word in &current.bits {
                write!(bits, "{word:016x}").ok()?;
            }
            if let Value::Object(fields) = &mut result {
                fields.insert("bitmap".to_owned(), Value::Str(bits));
            }
        }
        Some(result)
    })
}
