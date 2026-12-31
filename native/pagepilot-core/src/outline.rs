//! High-speed structural and symbol outliner for source code, markup,
//! configuration files, diffs, emails, calendars, and subtitles.

use std::path::Path;

use crate::json::{obj, Value};
use crate::text::{decode_file, DecodeError, LineUnits};

#[derive(Debug, Clone)]
pub struct SymbolEntry {
    pub unit: usize,
    pub location: String,
    pub kind: &'static str,
    pub name: String,
    pub preview: String,
    pub chars: usize,
}

fn clip_str(s: &str, max_chars: usize) -> String {
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i >= max_chars {
            break;
        }
        out.push(ch);
    }
    out
}

fn extract_ident(s: &str) -> String {
    let trimmed = s.trim_start();
    trimmed
        .chars()
        .take_while(|c| c.is_alphanumeric() || *c == '_' || *c == '$' || *c == '.')
        .collect()
}

pub fn detect_language(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    let filename = path
        .file_name()
        .and_then(|n| n.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    if filename == "dockerfile" || ext == "dockerfile" {
        return "dockerfile";
    }
    if filename == "makefile" || filename == "gnumakefile" || ext == "mk" || ext == "makefile" {
        return "makefile";
    }
    match ext.as_str() {
        "py" | "pyi" | "pyw" => "python",
        "js" | "mjs" | "cjs" | "jsx" => "javascript",
        "ts" | "mts" | "cts" | "tsx" => "typescript",
        "rs" => "rust",
        "c" | "h" | "cc" | "cpp" | "cxx" | "hpp" | "hh" | "hxx" => "c_cpp",
        "cs" | "csx" => "csharp",
        "go" => "go",
        "java" | "kt" | "kts" | "scala" => "jvm",
        "swift" => "swift",
        "rb" => "ruby",
        "php" => "php",
        "sh" | "bash" | "zsh" => "shell",
        "ps1" | "psm1" | "psd1" => "powershell",
        "sql" => "sql",
        "proto" => "protobuf",
        "graphql" | "gql" => "graphql",
        "css" | "scss" | "sass" | "less" => "css",
        "md" | "markdown" => "markdown",
        "rst" => "rst",
        "adoc" | "asciidoc" => "asciidoc",
        "org" => "org",
        "tex" => "latex",
        "toml" => "toml",
        "ini" | "cfg" | "conf" | "editorconfig" => "ini",
        "yaml" | "yml" => "yaml",
        "json" | "jsonc" | "json5" => "json",
        "xml" | "xaml" | "svg" | "csproj" | "fsproj" | "vbproj" | "props" | "targets" => "xml",
        "csv" | "tsv" => "csv",
        "diff" | "patch" => "diff",
        "eml" => "eml",
        "ics" => "ics",
        "vcf" => "vcf",
        "srt" | "vtt" => "subtitle",
        "lua" => "lua",
        "dart" => "dart",
        "zig" => "zig",
        "r" => "r",
        "vue" | "svelte" | "astro" => "component",
        _ => "text",
    }
}

fn match_code_symbol(lang: &str, raw_line: &str) -> Option<(&'static str, String)> {
    let trimmed = raw_line.trim();
    if trimmed.is_empty() {
        return None;
    }
    match lang {
        "python" => {
            if let Some(rest) = trimmed.strip_prefix("class ") {
                let name = extract_ident(rest);
                if !name.is_empty() {
                    return Some(("class", name));
                }
            }
            if let Some(rest) = trimmed
                .strip_prefix("async def ")
                .or_else(|| trimmed.strip_prefix("def "))
            {
                let name = extract_ident(rest);
                if !name.is_empty() {
                    return Some(("function", name));
                }
            }
        }
        "javascript" | "typescript" | "component" => {
            let s = trimmed
                .strip_prefix("export default ")
                .or_else(|| trimmed.strip_prefix("export "))
                .unwrap_or(trimmed);
            let s = s.strip_prefix("declare ").unwrap_or(s);
            let s = s.strip_prefix("abstract ").unwrap_or(s);
            if let Some(rest) = s.strip_prefix("class ") {
                let name = extract_ident(rest);
                if !name.is_empty() {
                    return Some(("class", name));
                }
            }
            if let Some(rest) = s.strip_prefix("interface ") {
                let name = extract_ident(rest);
                if !name.is_empty() {
                    return Some(("interface", name));
                }
            }
            if let Some(rest) = s.strip_prefix("type ") {
                let name = extract_ident(rest);
                if !name.is_empty() {
                    return Some(("type", name));
                }
            }
            if let Some(rest) = s.strip_prefix("enum ") {
                let name = extract_ident(rest);
                if !name.is_empty() {
                    return Some(("enum", name));
                }
            }
            if let Some(rest) = s
                .strip_prefix("async function ")
                .or_else(|| s.strip_prefix("async function* "))
                .or_else(|| s.strip_prefix("function* "))
                .or_else(|| s.strip_prefix("function "))
            {
                let name = extract_ident(rest);
                if !name.is_empty() {
                    return Some(("function", name));
                }
            }
            // const foo = (...) => or const foo = async (...) =>
            if let Some(rest) = s.strip_prefix("const ").or_else(|| s.strip_prefix("let ")) {
                if rest.contains("=>") || rest.contains("function(") || rest.contains("function ") {
                    let name = extract_ident(rest);
                    if !name.is_empty() {
                        return Some(("function", name));
                    }
                }
            }
        }
        "rust" => {
            let s = trimmed;
            let s = if let Some(after_pub) = s.strip_prefix("pub") {
                if after_pub.starts_with('(') {
                    after_pub
                        .find(')')
                        .map(|i| after_pub[i + 1..].trim_start())
                        .unwrap_or(s)
                } else if after_pub.starts_with(' ') {
                    after_pub.trim_start()
                } else {
                    s
                }
            } else {
                s
            };
            let s = s.strip_prefix("async ").unwrap_or(s);
            let s = s.strip_prefix("unsafe ").unwrap_or(s);
            let s = s.strip_prefix("const ").unwrap_or(s);
            for (prefix, kind) in [
                ("fn ", "function"),
                ("struct ", "struct"),
                ("enum ", "enum"),
                ("trait ", "trait"),
                ("impl ", "impl"),
                ("impl<", "impl"),
                ("mod ", "module"),
                ("type ", "type"),
                ("macro_rules! ", "macro"),
            ] {
                if let Some(rest) = s.strip_prefix(prefix) {
                    let name = clip_str(rest.split('{').next().unwrap_or(rest).trim(), 60);
                    if !name.is_empty() {
                        return Some((kind, name));
                    }
                }
            }
        }
        "go" => {
            if let Some(rest) = trimmed.strip_prefix("func ") {
                let name = clip_str(rest.split('{').next().unwrap_or(rest).trim(), 60);
                if !name.is_empty() {
                    return Some(("function", name));
                }
            }
            if let Some(rest) = trimmed.strip_prefix("type ") {
                let name = extract_ident(rest);
                let kind = if rest.contains("interface") {
                    "interface"
                } else if rest.contains("struct") {
                    "struct"
                } else {
                    "type"
                };
                if !name.is_empty() {
                    return Some((kind, name));
                }
            }
        }
        "csharp" | "jvm" | "swift" | "dart" => {
            if trimmed.starts_with("//") || trimmed.starts_with('*') || trimmed.starts_with("/*") {
                return None;
            }
            for (kw, kind) in [
                (" class ", "class"),
                (" struct ", "struct"),
                (" interface ", "interface"),
                (" enum ", "enum"),
                (" record ", "record"),
                (" protocol ", "interface"),
                (" namespace ", "namespace"),
                (" func ", "function"),
                (" fun ", "function"),
            ] {
                let padded = format!(" {} ", trimmed);
                if let Some(idx) = padded.find(kw) {
                    let rest = &padded[idx + kw.len()..];
                    let name = extract_ident(rest);
                    if !name.is_empty() {
                        return Some((kind, name));
                    }
                }
            }
            // C# / Java method heuristic: visibility modifier + return type + name(
            if (trimmed.starts_with("public ")
                || trimmed.starts_with("private ")
                || trimmed.starts_with("protected ")
                || trimmed.starts_with("internal "))
                && trimmed.contains('(')
                && !trimmed.ends_with(';')
            {
                if let Some(before_paren) = trimmed.split('(').next() {
                    if let Some(name) = before_paren.split_whitespace().last() {
                        if !name.is_empty()
                            && name
                                .chars()
                                .all(|c| c.is_alphanumeric() || c == '_' || c == '<' || c == '>')
                        {
                            return Some(("method", name.to_string()));
                        }
                    }
                }
            }
        }
        "c_cpp" => {
            if trimmed.starts_with("//") || trimmed.starts_with("/*") || trimmed.starts_with('*') {
                return None;
            }
            if let Some(rest) = trimmed.strip_prefix("#define ") {
                let name = extract_ident(rest);
                if !name.is_empty() {
                    return Some(("macro", name));
                }
            }
            for (prefix, kind) in [
                ("class ", "class"),
                ("struct ", "struct"),
                ("enum ", "enum"),
                ("namespace ", "namespace"),
                ("typedef struct ", "struct"),
            ] {
                if let Some(rest) = trimmed.strip_prefix(prefix) {
                    let name = extract_ident(rest);
                    if !name.is_empty() {
                        return Some((kind, name));
                    }
                }
            }
            // Top-level C/C++ function definition (starts at column 0, has '(' and '{' or ends with ')')
            if !raw_line.starts_with(' ')
                && !raw_line.starts_with('\t')
                && !trimmed.starts_with('#')
                && trimmed.contains('(')
                && !trimmed.ends_with(';')
                && !trimmed.starts_with("if ")
                && !trimmed.starts_with("for ")
                && !trimmed.starts_with("while ")
                && !trimmed.starts_with("switch ")
            {
                if let Some(before) = trimmed.split('(').next() {
                    if let Some(name) = before.split_whitespace().last() {
                        let clean = name.trim_start_matches('*');
                        if !clean.is_empty()
                            && clean
                                .chars()
                                .next()
                                .map(|c| c.is_alphabetic() || c == '_')
                                .unwrap_or(false)
                        {
                            return Some(("function", clean.to_string()));
                        }
                    }
                }
            }
        }
        "shell" | "powershell" => {
            if let Some(rest) = trimmed.strip_prefix("function ") {
                let name = extract_ident(rest);
                if !name.is_empty() {
                    return Some(("function", name));
                }
            }
            if lang == "shell" && trimmed.ends_with("() {") || trimmed.ends_with("(){") {
                let name = extract_ident(trimmed.split('(').next().unwrap_or(""));
                if !name.is_empty() {
                    return Some(("function", name));
                }
            }
        }
        "sql" => {
            let upper = trimmed.to_ascii_uppercase();
            for (prefix, kind) in [
                ("CREATE TABLE ", "table"),
                ("CREATE OR REPLACE TABLE ", "table"),
                ("CREATE VIEW ", "view"),
                ("CREATE OR REPLACE VIEW ", "view"),
                ("CREATE INDEX ", "index"),
                ("CREATE UNIQUE INDEX ", "index"),
                ("CREATE FUNCTION ", "function"),
                ("CREATE PROCEDURE ", "procedure"),
                ("CREATE TRIGGER ", "trigger"),
            ] {
                if upper.starts_with(prefix) {
                    let rest = &trimmed[prefix.len()..];
                    let rest = rest
                        .strip_prefix("IF NOT EXISTS ")
                        .or_else(|| rest.strip_prefix("if not exists "))
                        .unwrap_or(rest);
                    let name = clip_str(rest.split(&['(', ' ', '\t'][..]).next().unwrap_or(""), 60);
                    if !name.is_empty() {
                        return Some((kind, name));
                    }
                }
            }
        }
        "ruby" | "php" | "lua" | "zig" => {
            for (prefix, kind) in [
                ("class ", "class"),
                ("module ", "module"),
                ("def ", "function"),
                ("function ", "function"),
                ("local function ", "function"),
                ("pub fn ", "function"),
                ("fn ", "function"),
            ] {
                if let Some(rest) = trimmed.strip_prefix(prefix) {
                    let name = extract_ident(rest);
                    if !name.is_empty() {
                        return Some((kind, name));
                    }
                }
            }
        }
        "protobuf" | "graphql" => {
            for (prefix, kind) in [
                ("message ", "message"),
                ("service ", "service"),
                ("rpc ", "rpc"),
                ("enum ", "enum"),
                ("type ", "type"),
                ("input ", "input"),
                ("interface ", "interface"),
                ("query ", "query"),
                ("mutation ", "mutation"),
            ] {
                if let Some(rest) = trimmed.strip_prefix(prefix) {
                    let name = extract_ident(rest);
                    if !name.is_empty() {
                        return Some((kind, name));
                    }
                }
            }
        }
        "markdown" => {
            if trimmed.starts_with('#') {
                let hashes = trimmed.chars().take_while(|&c| c == '#').count();
                if (1..=6).contains(&hashes) && trimmed.chars().nth(hashes) == Some(' ') {
                    return Some(("heading", clip_str(trimmed, 90)));
                }
            }
        }
        "asciidoc" => {
            if trimmed.starts_with('=') {
                let eqs = trimmed.chars().take_while(|&c| c == '=').count();
                if (1..=6).contains(&eqs) && trimmed.chars().nth(eqs) == Some(' ') {
                    return Some(("heading", clip_str(trimmed, 90)));
                }
            }
        }
        "org" => {
            if trimmed.starts_with('*') {
                let stars = trimmed.chars().take_while(|&c| c == '*').count();
                if (1..=6).contains(&stars) && trimmed.chars().nth(stars) == Some(' ') {
                    return Some(("heading", clip_str(trimmed, 90)));
                }
            }
        }
        "latex" => {
            for prefix in [
                "\\chapter",
                "\\section",
                "\\subsection",
                "\\subsubsection",
                "\\paragraph",
            ] {
                if trimmed.starts_with(prefix) {
                    return Some(("heading", clip_str(trimmed, 90)));
                }
            }
        }
        "toml" | "ini" => {
            if trimmed.starts_with('[') && trimmed.ends_with(']') && trimmed.len() > 2 {
                return Some(("section", clip_str(trimmed, 80)));
            }
        }
        "yaml" => {
            if !raw_line.starts_with(' ')
                && !raw_line.starts_with('\t')
                && !trimmed.starts_with('#')
                && !trimmed.starts_with('-')
            {
                if let Some((k, _)) = trimmed.split_once(':') {
                    let key = k.trim();
                    if !key.is_empty() && key.len() <= 80 {
                        return Some(("key", key.to_string()));
                    }
                }
            }
        }
        "json" => {
            // Top-level key in pretty-printed JSON (2-space or tab indent)
            if (raw_line.starts_with("  \"") || raw_line.starts_with("\t\""))
                && trimmed.contains("\":")
            {
                if let Some(end) = trimmed[1..].find('"') {
                    let key = &trimmed[1..1 + end];
                    if !key.is_empty() && key.len() <= 80 {
                        return Some(("key", key.to_string()));
                    }
                }
            }
        }
        "dockerfile" => {
            let upper = trimmed.to_ascii_uppercase();
            if upper.starts_with("FROM ")
                || upper.starts_with("ENTRYPOINT ")
                || upper.starts_with("CMD ")
            {
                return Some(("stage", clip_str(trimmed, 90)));
            }
        }
        "makefile" => {
            if !raw_line.starts_with(' ')
                && !raw_line.starts_with('\t')
                && !trimmed.starts_with('#')
                && !trimmed.starts_with('.')
            {
                if let Some((target, rest)) = trimmed.split_once(':') {
                    if !rest.starts_with('=') && !target.contains('=') && !target.is_empty() {
                        return Some(("target", clip_str(target.trim(), 60)));
                    }
                }
            }
        }
        "diff" => {
            if trimmed.starts_with("diff --git ")
                || trimmed.starts_with("+++ ")
                || trimmed.starts_with("@@ ")
            {
                return Some(("hunk", clip_str(trimmed, 90)));
            }
        }
        "eml" => {
            for h in ["From:", "To:", "Subject:", "Date:"] {
                if trimmed.starts_with(h) {
                    return Some(("header", clip_str(trimmed, 90)));
                }
            }
        }
        "ics" => {
            if trimmed.starts_with("SUMMARY:")
                || trimmed.starts_with("DTSTART")
                || trimmed == "BEGIN:VEVENT"
            {
                return Some(("event", clip_str(trimmed, 90)));
            }
        }
        "vcf" => {
            if trimmed.starts_with("FN:")
                || trimmed.starts_with("ORG:")
                || trimmed.starts_with("EMAIL")
            {
                return Some(("contact", clip_str(trimmed, 90)));
            }
        }
        _ => {}
    }
    None
}

pub fn outline_text_file(
    path: &Path,
    start: usize,
    count: usize,
    max_bytes: u64,
) -> Result<Value, DecodeError> {
    let (content, encoding) = decode_file(path, max_bytes)?;
    let lang = detect_language(path);
    let mut symbols: Vec<SymbolEntry> = Vec::new();
    let mut total_symbols = 0usize;
    let begin = start.saturating_sub(1);
    let mut total_lines = 0usize;

    for (idx_zero, (line_no, raw_line)) in LineUnits::new(&content).enumerate() {
        total_lines = idx_zero + 1;
        if let Some((kind, name)) = match_code_symbol(lang, raw_line) {
            total_symbols += 1;
            if total_symbols <= begin || symbols.len() >= count {
                continue;
            }
            let trimmed = raw_line.trim();
            symbols.push(SymbolEntry {
                unit: total_lines,
                location: format!("line {}", line_no),
                kind,
                name,
                preview: clip_str(trimmed, 100),
                chars: raw_line.chars().count(),
            });
        }
    }

    // If structured symbols were found, return symbol-oriented outline;
    // otherwise fall back to standard unit-paged preview matching workspace_outline.
    if total_symbols > 0 {
        let end = begin.saturating_add(symbols.len());
        let entries: Vec<Value> = symbols
            .iter()
            .map(|s| {
                obj(vec![
                    ("unit", Value::Int(s.unit as i64)),
                    ("location", Value::Str(s.location.clone())),
                    ("kind", Value::Str(s.kind.to_string())),
                    ("name", Value::Str(s.name.clone())),
                    ("preview", Value::Str(s.preview.clone())),
                    ("chars", Value::Int(s.chars as i64)),
                ])
            })
            .collect();
        let next_start = if end < total_symbols {
            Some(Value::Int((end + 1) as i64))
        } else {
            None
        };
        return Ok(obj(vec![
            ("mode", Value::Str("symbols".to_string())),
            ("language", Value::Str(lang.to_string())),
            ("encoding", Value::Str(encoding.to_string())),
            ("total_lines", Value::Int(total_lines as i64)),
            ("total_symbols", Value::Int(total_symbols as i64)),
            ("entries", Value::Array(entries)),
            ("next_start", next_start.unwrap_or(Value::Null)),
            ("engine", Value::Str("rust".to_string())),
        ]));
    }

    // Plain unit preview pagination
    let mut entries = Vec::new();
    let mut following: Option<usize> = None;
    for (idx_zero, (line_no, raw_line)) in LineUnits::new(&content).enumerate() {
        let index = idx_zero + 1;
        if index < start {
            continue;
        }
        if entries.len() >= count {
            following = Some(index);
            break;
        }
        entries.push(obj(vec![
            ("unit", Value::Int(index as i64)),
            ("location", Value::Str(format!("line {}", line_no))),
            ("preview", Value::Str(clip_str(raw_line, 100))),
            ("chars", Value::Int(raw_line.chars().count() as i64)),
        ]));
    }
    Ok(obj(vec![
        ("mode", Value::Str("units".to_string())),
        ("language", Value::Str(lang.to_string())),
        ("encoding", Value::Str(encoding.to_string())),
        ("total_lines", Value::Int(total_lines as i64)),
        ("entries", Value::Array(entries)),
        (
            "next_start",
            following
                .map(|n| Value::Int(n as i64))
                .unwrap_or(Value::Null),
        ),
        ("engine", Value::Str("rust".to_string())),
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_python_rust_ts_symbols() {
        assert_eq!(
            match_code_symbol("python", "async def process_batch(items):"),
            Some(("function", "process_batch".to_string()))
        );
        assert_eq!(
            match_code_symbol("rust", "pub(crate) async fn run_engine(x: usize) {"),
            Some(("function", "run_engine(x: usize)".to_string()))
        );
        assert_eq!(
            match_code_symbol("typescript", "export interface HarnessPlugin {"),
            Some(("interface", "HarnessPlugin".to_string()))
        );
        assert_eq!(
            match_code_symbol("sql", "CREATE TABLE IF NOT EXISTS audit_log (id INT);"),
            Some(("table", "audit_log".to_string()))
        );
    }
}
