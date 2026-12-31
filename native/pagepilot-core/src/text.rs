//! High-performance text/code reader, line pager, literal/whole-word search,
//! multi-file workspace grep, and fast CJK/code-aware token estimation.

use std::collections::VecDeque;
use std::fs;
use std::io::Read;
use std::path::Path;

use crate::json::{obj, Value};

#[derive(Debug)]
pub enum DecodeError {
    Io(String),
    NonUtf8Fallback,
}

/// Decode file bytes to UTF-8 String.
/// Handles UTF-8 (with or without BOM) and UTF-16 LE/BE (with BOM).
/// If non-UTF-8 bytes exist (e.g. GB18030/Shift-JIS/Big5), returns NonUtf8Fallback
/// so the Python bridge can decode with full CJK codecs without silent corruption.
pub fn decode_file(path: &Path, max_bytes: u64) -> Result<(String, &'static str), DecodeError> {
    let file = fs::File::open(path).map_err(|e| DecodeError::Io(e.to_string()))?;
    let limit = max_bytes.min(32 * 1024 * 1024);
    let len = file
        .metadata()
        .map_err(|e| DecodeError::Io(e.to_string()))?
        .len();
    if len > limit {
        return Err(DecodeError::NonUtf8Fallback);
    }
    let mut bytes = Vec::with_capacity(len as usize + 1);
    file.take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| DecodeError::Io(e.to_string()))?;
    if bytes.len() as u64 > limit {
        return Err(DecodeError::NonUtf8Fallback);
    }
    let (content, encoding) = if bytes.starts_with(&[0xef, 0xbb, 0xbf])
        || bytes.starts_with(&[0xff, 0xfe])
        || bytes.starts_with(&[0xfe, 0xff])
    {
        decode_bytes(&bytes)?
    } else {
        if bytes.iter().take(8192).any(|&b| b == 0) {
            return Err(DecodeError::NonUtf8Fallback);
        }
        (
            String::from_utf8(bytes).map_err(|_| DecodeError::NonUtf8Fallback)?,
            "utf-8",
        )
    };
    // Match Python's universal newlines. Offsets are Unicode code points.
    if content.contains('\r') {
        return Ok((content.replace("\r\n", "\n").replace('\r', "\n"), encoding));
    }
    Ok((content, encoding))
}

pub fn decode_bytes(bytes: &[u8]) -> Result<(String, &'static str), DecodeError> {
    if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) {
        return match std::str::from_utf8(&bytes[3..]) {
            Ok(s) => Ok((s.to_string(), "utf-8-sig")),
            Err(_) => Err(DecodeError::NonUtf8Fallback),
        };
    }
    if bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] == 0xFE {
        let rest = &bytes[2..];
        if rest.len() % 2 != 0 {
            return Err(DecodeError::NonUtf8Fallback);
        }
        let u16s: Vec<u16> = rest
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16(&u16s)
            .map(|s| (s, "utf-16-le"))
            .map_err(|_| DecodeError::NonUtf8Fallback);
    }
    if bytes.len() >= 2 && bytes[0] == 0xFE && bytes[1] == 0xFF {
        let rest = &bytes[2..];
        if rest.len() % 2 != 0 {
            return Err(DecodeError::NonUtf8Fallback);
        }
        let u16s: Vec<u16> = rest
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect();
        return String::from_utf16(&u16s)
            .map(|s| (s, "utf-16-be"))
            .map_err(|_| DecodeError::NonUtf8Fallback);
    }
    // Check for NUL bytes that usually indicate binary files or BOM-less UTF-16
    if bytes.iter().take(8192).any(|&b| b == 0) {
        return Err(DecodeError::NonUtf8Fallback);
    }
    match std::str::from_utf8(bytes) {
        Ok(s) => Ok((s.to_string(), "utf-8")),
        Err(_) => Err(DecodeError::NonUtf8Fallback),
    }
}

/// Match TextIOWrapper.readline(4096) including continuation units.
#[derive(Clone)]
pub struct LineUnits<'a> {
    rest: &'a str,
    line: usize,
}

impl<'a> LineUnits<'a> {
    pub fn new(text: &'a str) -> Self {
        Self {
            rest: text,
            line: 1,
        }
    }
}

impl<'a> Iterator for LineUnits<'a> {
    type Item = (usize, &'a str);
    fn next(&mut self) -> Option<Self::Item> {
        if self.rest.is_empty() {
            return None;
        }
        let line = self.line;
        let bytes = self.rest.as_bytes();
        let end = bytes[..bytes.len().min(4096)]
            .iter()
            .position(|&b| b == b'\n')
            .map(|n| n + 1)
            .unwrap_or_else(|| {
                if bytes.len() <= 4096 {
                    return bytes.len();
                }
                let mut i = 0;
                for (pos, c) in self.rest.char_indices().take(4096) {
                    i = pos + c.len_utf8();
                    if c == '\n' {
                        break;
                    }
                }
                i
            });
        let (unit, rest) = self.rest.split_at(end);
        self.rest = rest;
        if unit.ends_with('\n') {
            self.line += 1;
        }
        Some((line, unit))
    }
}

fn char_slice(s: &str, start_char: usize, max_chars: usize) -> Option<(&str, usize, usize)> {
    let mut iter = s.char_indices();
    let total_chars = s.chars().count();
    if start_char > total_chars {
        return None;
    }
    let start_byte = if start_char == total_chars {
        s.len()
    } else {
        iter.nth(start_char).map(|(b, _)| b).unwrap_or(s.len())
    };
    let mut taken = 0usize;
    let mut end_byte = start_byte;
    for (rel_b, ch) in s[start_byte..].char_indices() {
        if taken >= max_chars {
            break;
        }
        taken += 1;
        end_byte = start_byte + rel_b + ch.len_utf8();
    }
    Some((&s[start_byte..end_byte], start_char + taken, total_chars))
}

pub fn read_text_file(
    path: &Path,
    start: usize,
    count: usize,
    max_chars: usize,
    offset: usize,
    max_bytes: u64,
) -> Result<Value, DecodeError> {
    let (content, encoding) = decode_file(path, max_bytes)?;
    let mut units = Vec::new();
    let mut used = 0usize;
    let mut following: Option<Value> = None;

    for (idx_zero, (line_no, raw_line)) in LineUnits::new(&content).enumerate() {
        let index = idx_zero + 1;
        if index < start {
            continue;
        }
        if units.len() >= count || used >= max_chars {
            following = Some(obj(vec![
                ("start", Value::Int(index as i64)),
                ("offset", Value::Int(0)),
            ]));
            break;
        }
        let begin = if index == start { offset } else { 0 };
        let budget = max_chars.saturating_sub(used);
        let (part, end_char, total_chars) = match char_slice(raw_line, begin, budget) {
            Some(v) => v,
            None => {
                return Err(DecodeError::Io("offset 超出内容范围。".to_string()));
            }
        };
        let complete = end_char == total_chars;
        let part_chars = end_char - begin;
        units.push(obj(vec![
            ("unit", Value::Int(index as i64)),
            ("location", Value::Str(format!("line {}", line_no))),
            ("offset", Value::Int(begin as i64)),
            ("text", Value::Str(part.to_string())),
            ("complete", Value::Bool(complete)),
        ]));
        used += part_chars;
        if !complete {
            following = Some(obj(vec![
                ("start", Value::Int(index as i64)),
                ("offset", Value::Int(end_char as i64)),
            ]));
            break;
        }
    }

    Ok(obj(vec![
        ("units", Value::Array(units)),
        ("next", following.unwrap_or(Value::Null)),
        ("chars", Value::Int(used as i64)),
        ("encoding", Value::Str(encoding.to_string())),
        ("engine", Value::Str("rust".to_string())),
    ]))
}

#[inline]
fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn find_match_in_line(
    line: &str,
    query: &str,
    query_lower: &str,
    case_sensitive: bool,
    whole_word: bool,
) -> Option<usize> {
    if query.is_empty() {
        return None;
    }
    if case_sensitive {
        let mut search_from = 0usize;
        while let Some(rel) = line[search_from..].find(query) {
            let pos = search_from + rel;
            if !whole_word || check_word_boundary(line, pos, pos + query.len()) {
                return Some(pos);
            }
            search_from = pos + 1;
            while search_from < line.len() && !line.is_char_boundary(search_from) {
                search_from += 1;
            }
        }
        None
    } else if line.is_ascii() && query.is_ascii() {
        // Ultra-fast zero-allocation ASCII case-insensitive scan
        let hay = line.as_bytes();
        let needle = query_lower.as_bytes();
        if needle.len() > hay.len() {
            return None;
        }
        let first = needle[0];
        let limit = hay.len() - needle.len();
        let mut i = 0usize;
        while i <= limit {
            if hay[i].to_ascii_lowercase() == first {
                let mut matched = true;
                for j in 1..needle.len() {
                    if hay[i + j].to_ascii_lowercase() != needle[j] {
                        matched = false;
                        break;
                    }
                }
                if matched && (!whole_word || check_word_boundary(line, i, i + needle.len())) {
                    return Some(i);
                }
            }
            i += 1;
        }
        None
    } else {
        // Full Unicode case-insensitive search
        let lower = line.to_lowercase();
        let mut search_from = 0usize;
        while let Some(rel) = lower[search_from..].find(query_lower) {
            let pos = search_from + rel;
            if !whole_word || check_word_boundary(&lower, pos, pos + query_lower.len()) {
                // Map char index from lower back to original line byte index
                let char_idx = lower[..pos].chars().count();
                let orig_byte = line
                    .char_indices()
                    .nth(char_idx)
                    .map(|(b, _)| b)
                    .unwrap_or(0);
                return Some(orig_byte);
            }
            search_from = pos + 1;
            while search_from < lower.len() && !lower.is_char_boundary(search_from) {
                search_from += 1;
            }
        }
        None
    }
}

fn check_word_boundary(s: &str, start_byte: usize, end_byte: usize) -> bool {
    let before_ok = s[..start_byte]
        .chars()
        .next_back()
        .map(|c| !is_word_char(c))
        .unwrap_or(true);
    let after_ok = s[end_byte..]
        .chars()
        .next()
        .map(|c| !is_word_char(c))
        .unwrap_or(true);
    before_ok && after_ok
}

fn extract_snippet(line: &str, match_byte: usize, query_chars: usize) -> (usize, String) {
    let match_char = line[..match_byte].chars().count();
    let start_char = match_char.saturating_sub(100);
    let want_chars = (match_char - start_char) + query_chars + 180;
    let (slice, _, _) = char_slice(line, start_char, want_chars).unwrap_or((line, 0, 0));
    (
        start_char,
        slice.trim_end_matches(&['\r', '\n'][..]).to_string(),
    )
}

pub fn search_text_file(
    path: &Path,
    query: &str,
    start: usize,
    scan_units: usize,
    limit: usize,
    case_sensitive: bool,
    whole_word: bool,
    max_bytes: u64,
) -> Result<Value, DecodeError> {
    let (content, _enc) = decode_file(path, max_bytes)?;
    let query_lower = query.to_lowercase();
    let query_chars = query.chars().count();
    let mut hits = Vec::new();
    let mut last = start.saturating_sub(1);
    let mut following: Option<usize> = None;

    for (idx_zero, (line_no, raw_line)) in LineUnits::new(&content).enumerate() {
        let index = idx_zero + 1;
        if index < start {
            continue;
        }
        if index >= start + scan_units || hits.len() >= limit {
            following = Some(index);
            break;
        }
        last = index;
        if let Some(byte_pos) =
            find_match_in_line(raw_line, query, &query_lower, case_sensitive, whole_word)
        {
            let (offset, snippet) = extract_snippet(raw_line, byte_pos, query_chars);
            hits.push(obj(vec![
                ("unit", Value::Int(index as i64)),
                ("location", Value::Str(format!("line {}", line_no))),
                ("offset", Value::Int(offset as i64)),
                ("snippet", Value::Str(snippet)),
            ]));
        }
    }

    let scanned_units = if last >= start { last - start + 1 } else { 0 };
    Ok(obj(vec![
        ("hits", Value::Array(hits)),
        ("scanned_units", Value::Int(scanned_units as i64)),
        (
            "next_start",
            following
                .map(|n| Value::Int(n as i64))
                .unwrap_or(Value::Null),
        ),
        ("complete", Value::Bool(following.is_none())),
        ("engine", Value::Str("rust".to_string())),
    ]))
}

pub struct GrepTarget {
    pub file_id: String,
    pub name: String,
    pub path: String,
    pub revision: String,
}

pub fn grep_files(
    targets: &[GrepTarget],
    query: &str,
    max_hits: usize,
    max_per_file: usize,
    context_lines: usize,
    case_sensitive: bool,
    whole_word: bool,
    max_bytes: u64,
) -> Value {
    let query_lower = query.to_lowercase();
    let query_chars = query.chars().count();
    let mut hits = Vec::new();
    let mut files_searched = 0usize;
    let mut files_matched = 0usize;
    let mut skipped_non_utf8 = Vec::new();
    let mut truncated = false;

    for target in targets {
        if hits.len() >= max_hits {
            truncated = true;
            break;
        }
        let path = Path::new(&target.path);
        let content = match decode_file(path, max_bytes) {
            Ok((text, _)) => text,
            Err(DecodeError::NonUtf8Fallback) => {
                skipped_non_utf8.push(Value::Str(target.file_id.clone()));
                continue;
            }
            Err(DecodeError::Io(_)) => {
                truncated = true;
                continue;
            }
        };
        files_searched += 1;

        let mut lines = LineUnits::new(&content).enumerate();
        let mut previous = VecDeque::with_capacity(context_lines);
        let mut file_hits = 0usize;
        while let Some((i, (line_no, raw_line))) = lines.next() {
            if file_hits >= max_per_file || hits.len() >= max_hits {
                truncated = true;
                break;
            }
            if let Some(byte_pos) =
                find_match_in_line(raw_line, query, &query_lower, case_sensitive, whole_word)
            {
                file_hits += 1;
                let (offset, snippet) = extract_snippet(raw_line, byte_pos, query_chars);
                let mut fields = vec![
                    ("file_id", Value::Str(target.file_id.clone())),
                    ("name", Value::Str(target.name.clone())),
                    ("revision", Value::Str(target.revision.clone())),
                    ("unit", Value::Int((i + 1) as i64)),
                    ("location", Value::Str(format!("line {}", line_no))),
                    ("offset", Value::Int(offset as i64)),
                    ("snippet", Value::Str(snippet)),
                ];
                if context_lines > 0 {
                    let context = |(ln, s): (usize, &str)| {
                        Value::Str(format!(
                            "line {}: {}",
                            ln,
                            s.chars().take(200).collect::<String>().trim_end()
                        ))
                    };
                    let ctx_before = previous.iter().copied().map(context).collect();
                    let ctx_after = lines
                        .clone()
                        .take(context_lines)
                        .map(|(_, pair)| context(pair))
                        .collect();
                    fields.push(("before", Value::Array(ctx_before)));
                    fields.push(("after", Value::Array(ctx_after)));
                }
                hits.push(obj(fields));
            }
            if context_lines > 0 {
                if previous.len() == context_lines {
                    previous.pop_front();
                }
                previous.push_back((line_no, raw_line));
            }
        }
        if file_hits > 0 {
            files_matched += 1;
        }
    }

    obj(vec![
        ("hits", Value::Array(hits)),
        ("files_searched", Value::Int(files_searched as i64)),
        ("files_matched", Value::Int(files_matched as i64)),
        ("truncated", Value::Bool(truncated)),
        ("fallback_files", Value::Array(skipped_non_utf8)),
        ("engine", Value::Str("rust".to_string())),
    ])
}

/// Fast CJK + code-aware token count estimator (sub-millisecond even for megabyte texts).
pub fn estimate_tokens(text: &str) -> usize {
    let mut ascii_word = 0usize;
    let mut ascii_punct = 0usize;
    let mut cjk = 0usize;
    let mut other = 0usize;
    for ch in text.chars() {
        let code = ch as u32;
        if code < 0x80 {
            if ch.is_ascii_alphanumeric() {
                ascii_word += 1;
            } else if !ch.is_ascii_whitespace() {
                ascii_punct += 1;
            }
        } else if (0x4E00..=0x9FFF).contains(&code)
            || (0x3400..=0x4DBF).contains(&code)
            || (0x3000..=0x303F).contains(&code)
            || (0xFF00..=0xFFEF).contains(&code)
        {
            cjk += 1;
        } else {
            other += 1;
        }
    }
    // Empirically calibrated for GPT/Claude/DeepSeek BPE tokenizers:
    // ~3.8 ASCII alphanumeric chars/token, ~1.5 code punctuation chars/token, ~0.75 CJK chars/token.
    ((ascii_word + 3) / 4) + ((ascii_punct * 2 + 2) / 3) + ((cjk * 4 + 2) / 3) + ((other + 1) / 2)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf16_and_search() {
        let mut bytes = vec![0xFF, 0xFE];
        for u in "alpha\nBeta_Token = 42\n中文测试\n".encode_utf16() {
            bytes.extend_from_slice(&u.to_le_bytes());
        }
        let (decoded, enc) = decode_bytes(&bytes).unwrap();
        assert_eq!(enc, "utf-16-le");
        assert!(decoded.contains("中文测试"));
        assert!(
            find_match_in_line("Beta_Token = 42", "beta_token", "beta_token", false, true)
                .is_some()
        );
        assert!(find_match_in_line("Beta_Token = 42", "beta", "beta", false, true).is_none());
        assert!(find_match_in_line("Beta_Token = 42", "beta", "beta", false, false).is_some());
    }
}
