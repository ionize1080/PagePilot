//! Static, read-only search index. Little-endian header and lexicon, document
//! offsets and primary tools, gap-coded postings, then UTF-8 stored fields.
//! Only the lexicon and document offsets are loaded when the process starts.
use crate::{
    err_val,
    json::{self, obj, Value},
    ok_val,
};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap, HashSet, VecDeque},
    fs::File,
    io::{self, BufRead, BufReader, BufWriter, Read, Seek, SeekFrom, Write},
    path::Path,
};
const MAGIC: &[u8; 8] = b"PPGUID02";
const MAX_DOCS: usize = 1_000_000;
fn invalid() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, "Invalid guide index")
}
fn tokens(text: &str) -> Vec<String> {
    let mut result = Vec::new();
    let mut previous = None;
    for c in text.chars() {
        if matches!(c,'\u{3400}'..='\u{9fff}'|'\u{20000}'..='\u{323af}') {
            if let Some(p) = previous {
                result.push(format!("{p}{c}"));
            }
            previous = Some(c);
        } else {
            previous = None;
        }
    }
    for w in text.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_')) {
        if w.len() < 2
            || w.len() > 140
            || matches!(
                w,
                "how"
                    | "can"
                    | "does"
                    | "my"
                    | "you"
                    | "please"
                    | "what"
                    | "which"
                    | "want"
                    | "this"
                    | "into"
                    | "those"
                    | "that"
                    | "its"
                    | "actually"
                    | "there"
                    | "am"
                    | "are"
                    | "me"
                    | "just"
                    | "then"
                    | "using"
                    | "could"
                    | "would"
                    | "we"
                    | "our"
            )
            || matches!(
                w,
                "to" | "or"
                    | "the"
                    | "on"
                    | "in"
                    | "of"
                    | "by"
                    | "as"
                    | "at"
                    | "if"
                    | "an"
                    | "and"
                    | "is"
                    | "use"
                    | "for"
                    | "with"
                    | "it"
                    | "from"
                    | "do"
                    | "be"
                    | "only"
                    | "after"
                    | "before"
                    | "optional"
                    | "required"
            )
        {
            continue;
        }
        result.push(w.to_owned());
        // Inflect words but never change a machine identifier or its spelling.
        if w.len() > 4 && w.ends_with('s') && !w.ends_with("ss") && !w.contains('_') {
            if let Some(stem) = w.strip_suffix("ies") {
                result.push(format!("{stem}y"));
            } else {
                result.push(w[..w.len() - 1].to_owned());
            }
        }
        if w.contains('_') {
            for part in w.split('_').filter(|s| {
                s.len() > 2 && !matches!(*s, "word" | "live" | "pagepilot" | "workspace" | "agent")
            }) {
                result.push(part.to_owned());
            }
        }
    }
    result
}
fn varint(out: &mut Vec<u8>, mut n: u32) {
    while n >= 128 {
        out.push(n as u8 | 128);
        n >>= 7;
    }
    out.push(n as u8)
}
fn decode(bytes: &mut &[u8]) -> io::Result<u32> {
    let mut v = 0;
    for shift in (0..32).step_by(7) {
        let (&b, rest) = bytes.split_first().ok_or_else(invalid)?;
        *bytes = rest;
        if shift == 28 && b > 15 {
            return Err(invalid());
        }
        v |= u32::from(b & 127) << shift;
        if b < 128 {
            return Ok(v);
        }
    }
    Err(invalid())
}
fn size(n: usize) -> io::Result<[u8; 4]> {
    Ok(u32::try_from(n).map_err(|_| invalid())?.to_le_bytes())
}
fn number(r: &mut impl Read) -> io::Result<usize> {
    let mut buf = [0; 4];
    r.read_exact(&mut buf)?;
    Ok(u32::from_le_bytes(buf) as usize)
}
fn put_str(w: &mut impl Write, s: &str) -> io::Result<()> {
    w.write_all(&size(s.len())?)?;
    w.write_all(s.as_bytes())
}
fn string(r: &mut impl Read, n: usize) -> io::Result<String> {
    if n > 4096 {
        return Err(invalid());
    }
    let mut buf = vec![0; n];
    r.read_exact(&mut buf)?;
    String::from_utf8(buf).map_err(|_| invalid())
}
pub fn build(input: impl BufRead, output: impl Write) -> io::Result<()> {
    let mut terms = BTreeMap::<String, Vec<(u32, u32)>>::new();
    let mut docs = Vec::new();
    let mut tools = BTreeMap::new();
    let mut fields = Vec::new();
    let mut refs = HashSet::new();
    let mut families = BTreeMap::new();
    for line in input.lines() {
        let line = line?;
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut parts = line.split('|');
        let (Some(aliases), Some(names), Some(body), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            return Err(invalid());
        };
        // Main text, then optional drill-down fields. The latter are still
        // searchable, but their boilerplate must not outrank a precise title.
        let mut pieces = body.split('\t');
        let summary = pieces.next().ok_or_else(invalid)?;
        let extra = pieces.next().unwrap_or_default();
        let class = pieces.next().unwrap_or("route");
        let primary = names.split_whitespace().next().ok_or_else(invalid)?;
        let topic = aliases.split(',').next().unwrap();
        let id = docs.len() as u32;
        if topic.is_empty()
            || summary.trim().is_empty()
            || line.len() > 4096
            || summary.chars().count() > 450
            || pieces.next().is_some()
            || docs.len() >= MAX_DOCS
        {
            return Err(invalid());
        }
        // Stable addresses for this exact text, independent of record order.
        // Never use an address as a permission or a file reference.
        let stored = format!("{topic}|{names}|{summary}\t{extra}");
        let code = stored.bytes().fold(0xcbf29ce484222325u64, |n, b| {
            (n ^ u64::from(b)).wrapping_mul(0x100000001b3)
        }) & 0xffffffffff;
        if !refs.insert(code) {
            return Err(invalid());
        }
        let address = format!("@{code:010x}");
        let count = tools.len();
        let tool = *tools.entry(primary.to_owned()).or_insert(count);
        let words = tokens(&summary.to_lowercase());
        let factor = match class {
            "route" => 1.65,
            "error" => 1.6,
            "tool" => 1.1,
            "parameter" => 1.0,
            "setting" => 1.0,
            "case" => 0.86,
            _ => return Err(invalid()),
        };
        let stored = format!("{address}|{stored}");
        if stored.len() > 4096 {
            return Err(invalid());
        }
        let pattern = topic.split_once(" / ").filter(|_| class == "case");
        let family = if let Some((_, task)) = pattern {
            let next = families.len() + 1;
            *families.entry(task.to_owned()).or_insert(next)
        } else {
            0
        };
        docs.push((
            fields.len(),
            stored.len(),
            tool,
            words.len(),
            factor,
            family,
        ));
        fields.extend_from_slice(stored.as_bytes());
        let mut tf = HashMap::<String, u32>::new();
        tf.insert(format!("={address}"), 255);
        if let Some((domain, _)) = pattern {
            tf.insert(format!("~{}", domain.to_lowercase()), 38);
        }
        for (i, alias) in aliases.to_lowercase().split(',').enumerate() {
            let alias = alias.trim();
            if alias.is_empty() || alias.starts_with('@') {
                return Err(invalid());
            }
            tf.entry(format!("={alias}")).or_insert(if i == 0 {
                500
            } else if class == "error" {
                110
            } else if class == "route" {
                80
            } else {
                48
            });
            // Phrase lookup also works inside a longer natural-language question.
            if matches!(class, "route" | "error") {
                tf.entry(format!("~{alias}")).or_insert(
                    if class == "error" && alias.starts_with("word_") {
                        140
                    } else if class == "error" && alias.starts_with("pp_") {
                        65
                    } else if alias.contains(' ')
                        || alias.contains('_')
                        || !alias.is_ascii() && alias.chars().count() >= 4
                    {
                        26
                    } else {
                        8
                    },
                );
            }
        }
        for (i, name) in names.split_whitespace().enumerate() {
            let exact = topic == primary && i == 0;
            let priority = if exact {
                230
            } else if i == 0 {
                if class == "route" {
                    24
                } else {
                    8
                }
            } else {
                3
            };
            tf.entry(format!("={name}"))
                .and_modify(|v| *v = (*v).max(priority))
                .or_insert(priority);
            if i == 0 {
                tf.insert(format!("+{name}"), if exact { 15 } else { 12 });
            }
        }
        for (field, weight) in [(aliases, 8), (names, 2)] {
            for term in tokens(&field.to_lowercase())
                .into_iter()
                .collect::<HashSet<_>>()
            {
                *tf.entry(term).or_default() += weight;
            }
        }
        for word in words {
            *tf.entry(word).or_default() += 1;
        }
        // Body-only occurrences count once per article, regardless of how many
        // times a parameter or scalar is repeated in an example data set.
        for word in tokens(&extra.to_lowercase()) {
            tf.entry(word).or_insert(0);
        }
        for (term, n) in tf {
            terms.entry(term).or_default().push((id, n));
        }
    }
    let n = docs.len();
    if n == 0 {
        return Err(invalid());
    }
    let avg = (docs.iter().map(|d| d.3).sum::<usize>() as f64 / n as f64).max(1.);
    let mut w = BufWriter::new(output);
    w.write_all(MAGIC)?;
    for num in [n, tools.len(), terms.len()] {
        w.write_all(&size(num)?)?;
    }
    for (name, id) in tools {
        put_str(&mut w, &name)?;
        w.write_all(&size(id)?)?;
    }
    for &(start, len, tool, _, _, family) in &docs {
        for num in [start, len, tool, family] {
            w.write_all(&size(num)?)?;
        }
    }
    // Store the BM25 contribution once, including IDF and length normalization.
    let mut postings = Vec::new();
    for (term, rows) in terms {
        let begin = postings.len();
        let idf = ((n as f64 + 1.) / (rows.len() as f64 + 0.5)).ln();
        let mut last = 0;
        for (id, freq) in rows {
            let tf = freq as f64;
            let dl = docs[id as usize].3 as f64;
            let score = if term.starts_with(['=', '+', '~']) {
                tf
            } else if freq == 0 {
                idf * 0.32
            } else {
                docs[id as usize].4 * idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * dl / avg))
            };
            varint(&mut postings, id - last);
            last = id;
            varint(&mut postings, (score * 1000.).round().max(1.) as u32);
        }
        put_str(&mut w, &term)?;
        w.write_all(&size(postings.len() - begin)?)?;
    }
    w.write_all(&postings)?;
    w.write_all(&fields)?;
    w.flush()
}

fn identifier(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}
struct Ranking {
    key: String,
    ids: Vec<u32>,
    related: Vec<Value>,
}
struct Index {
    file: File,
    tools: Vec<String>,
    docs: Vec<(usize, usize, usize, usize)>,
    terms: HashMap<String, (u64, usize)>,
    fields: u64,
    cache: VecDeque<Ranking>,
}
impl Index {
    fn open(path: &Path) -> io::Result<Self> {
        let mut r = BufReader::new(File::open(path)?);
        let mut magic = [0; 8];
        r.read_exact(&mut magic)?;
        let (n, t, v) = (number(&mut r)?, number(&mut r)?, number(&mut r)?);
        if &magic != MAGIC || n > MAX_DOCS || t > 4096 || v > 4_000_000 {
            return Err(invalid());
        }
        let mut tools = vec![String::new(); t];
        for _ in 0..t {
            let len = number(&mut r)?;
            let s = string(&mut r, len)?;
            *tools.get_mut(number(&mut r)?).ok_or_else(invalid)? = s;
        }
        let mut docs = Vec::with_capacity(n);
        let mut bytes = 0;
        for _ in 0..n {
            let (start, len, tool) = (number(&mut r)?, number(&mut r)?, number(&mut r)?);
            let family = number(&mut r)?;
            if tool >= t || family > n || len > 4096 || start != bytes {
                return Err(invalid());
            }
            docs.push((start, len, tool, family));
            bytes += len;
        }
        let mut terms = HashMap::new();
        let mut cursor = 0;
        for _ in 0..v {
            let len = number(&mut r)?;
            let term = string(&mut r, len)?;
            let length = number(&mut r)?;
            if length > 10 * n {
                return Err(invalid());
            }
            terms.insert(term, (cursor, length));
            cursor += length as u64;
        }
        let base = r.stream_position()?;
        let fields = base + cursor;
        if fields + bytes as u64 != r.get_ref().metadata()?.len() {
            return Err(invalid());
        }
        for value in terms.values_mut() {
            value.0 += base;
        }
        Ok(Self {
            file: r.into_inner(),
            docs,
            tools,
            terms,
            fields,
            cache: VecDeque::new(),
        })
    }
    fn rank(&mut self, q: &str, allowed: &HashSet<&str>, key: String) -> io::Result<Ranking> {
        let can_use: Vec<_> = self
            .tools
            .iter()
            .map(|s| allowed.contains(s.as_str()))
            .collect();
        // Dense integer accumulator and touched list avoid repeated allocation
        // and hashing on common terms. Sort once per scoped query, cache IDs.
        let mut scores = vec![0u64; self.docs.len()];
        let mut touched = Vec::new();
        let mut terms = BTreeSet::from([format!("={q}")]);
        if !q.starts_with('@') {
            let raw: HashSet<_> = q
                .split(|c: char| !c.is_ascii_alphanumeric() && c != '_')
                .filter(|w| !w.is_empty())
                .collect();

            for token in tokens(q) {
                terms.insert(token);
            }
            for name in raw {
                if name != q {
                    terms.insert(format!("+{name}"));
                }
            }
            // Match phrases on word boundaries (Chinese has no spaces).
            let mut starts: Vec<usize> = q.char_indices().map(|x| x.0).collect();
            starts.push(q.len());
            for (i, &start) in starts[..starts.len() - 1].iter().enumerate() {
                if start > 0
                    && identifier(q.as_bytes()[start - 1])
                    && identifier(q.as_bytes()[start])
                {
                    continue;
                }
                for &end in starts.iter().take(i + 49).skip(i + 2) {
                    if end < q.len()
                        && identifier(q.as_bytes()[end])
                        && identifier(q.as_bytes()[end - 1])
                    {
                        continue;
                    }
                    let phrase = &q[start..end];
                    if phrase == q || (phrase == "pp_no_commit" && q.contains("word_")) {
                        continue;
                    }
                    let key = format!("~{phrase}");
                    if self.terms.contains_key(&key) {
                        terms.insert(key);
                    }
                }
            }
        }
        let mut buf = Vec::new();
        for term in terms {
            let Some(&(start, len)) = self.terms.get(&term) else {
                continue;
            };
            self.file.seek(SeekFrom::Start(start))?;
            buf.resize(len, 0);
            self.file.read_exact(&mut buf)?;
            let mut b = &buf[..];
            let mut id = 0u32;
            while !b.is_empty() {
                id = id.checked_add(decode(&mut b)?).ok_or_else(invalid)?;
                let score = decode(&mut b)?;
                let tool = self.docs.get(id as usize).ok_or_else(invalid)?.2;
                if can_use[tool] {
                    let v = &mut scores[id as usize];
                    if *v == 0 {
                        touched.push(id);
                    }
                    *v += u64::from(score.max(1));
                }
            }
        }
        let mut ranked: Vec<_> = touched
            .into_iter()
            .map(|id| (id, scores[id as usize]))
            .collect();
        ranked.sort_unstable_by_key(|&(id, score)| (std::cmp::Reverse(score), id));
        // Reserve the first page for distinct approaches of comparable
        // relevance. Keep every displaced example in score order afterwards.
        let threshold = ranked.first().map_or(0, |x| x.1 / 2);
        let mut first = Vec::with_capacity(5);
        let mut patterns = HashSet::new();
        for &(id, score) in &ranked {
            if score < threshold || first.len() == 5 {
                break;
            }
            let group = self.docs[id as usize].3;
            if group == 0 || patterns.insert(group) {
                first.push(id);
            }
        }
        let mut ids = Vec::with_capacity(ranked.len());
        ids.extend_from_slice(&first);
        ids.extend(
            ranked
                .into_iter()
                .map(|x| x.0)
                .filter(|id| !first.contains(id)),
        );
        let mut seen = HashSet::new();
        let related = ids
            .iter()
            .map(|id| self.docs[*id as usize].2)
            .filter(|tool| seen.insert(*tool))
            .map(|tool| Value::Str(self.tools[tool].clone()))
            .collect();
        Ok(Ranking { key, ids, related })
    }
    fn search(&mut self, args: &Value) -> io::Result<Value> {
        let q = args
            .get("query")
            .and_then(Value::as_str)
            .ok_or_else(invalid)?
            .trim()
            .to_lowercase();
        let catalog = args
            .get("available")
            .and_then(Value::as_array)
            .ok_or_else(invalid)?;
        if q.is_empty() || q.chars().count() > 140 || catalog.len() > 512 {
            return Err(invalid());
        }
        let allowed: HashSet<_> = catalog.iter().filter_map(Value::as_str).collect();
        let offset = args.get("offset").and_then(Value::as_usize).unwrap_or(0);
        let limit = args
            .get("limit")
            .and_then(Value::as_usize)
            .unwrap_or(3)
            .clamp(1, 5);
        let key = format!("{}\n{}", q, args.get("available").unwrap().to_json_string());
        let ranked = if let Some(i) = self.cache.iter().position(|r| r.key == key) {
            self.cache.remove(i).unwrap()
        } else {
            self.rank(&q, &allowed, key)?
        };
        let total = ranked.ids.len();
        let mut items = Vec::new();
        for &id in ranked.ids.iter().skip(offset).take(limit) {
            let (start, len, _, _) = self.docs[id as usize];
            self.file
                .seek(SeekFrom::Start(self.fields + start as u64))?;
            let stored = string(&mut self.file, len)?;
            let mut p = stored.split('|');
            let address = p.next().ok_or_else(invalid)?;
            let topic = p.next().ok_or_else(invalid)?;
            let names = p
                .next()
                .ok_or_else(invalid)?
                .split_whitespace()
                .filter(|s| allowed.contains(*s))
                .map(|s| Value::Str(s.to_owned()))
                .collect();
            let (summary, extra) = p
                .next()
                .ok_or_else(invalid)?
                .split_once('\t')
                .ok_or_else(invalid)?;
            let text = if q == address && !extra.is_empty() {
                format!("{summary} {extra}")
            } else {
                summary.to_string()
            };
            let mut fields = vec![
                ("topic", Value::Str(topic.to_owned())),
                ("tools", Value::Array(names)),
                ("text", Value::Str(text)),
            ];
            if q != address {
                fields.push(("ref", Value::Str(address.to_owned())));
            }
            items.push(obj(fields));
        }
        let next = offset.saturating_add(items.len());
        let result = obj(vec![
            ("items", Value::Array(items)),
            ("related", Value::Array(ranked.related.clone())),
            ("total", Value::Int(total as i64)),
            ("offset", Value::Int(offset as i64)),
            (
                "next",
                if next < total {
                    Value::Int(next as i64)
                } else {
                    Value::Null
                },
            ),
        ]);
        self.cache.push_front(ranked);
        while self.cache.len() > 32
            || self.cache.iter().map(|r| r.ids.len()).sum::<usize>() > MAX_DOCS
        {
            self.cache.pop_back();
        }
        Ok(result)
    }
}
pub fn serve(path: &Path) -> io::Result<()> {
    let mut index = Index::open(path)?;
    let mut out = io::stdout().lock();
    for line in io::stdin().lock().lines() {
        let reply = match json::parse(&line?)
            .ok()
            .and_then(|req| index.search(&req).ok())
        {
            Some(v) => ok_val(v),
            None => err_val("Invalid guide request"),
        };
        writeln!(out, "{}", reply.to_json_string())?;
        out.flush()?;
    }
    Ok(())
}
