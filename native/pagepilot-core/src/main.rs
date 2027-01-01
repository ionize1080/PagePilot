//! PagePilot Native Rust Accelerator (`pagepilot-core`).
//!
//! Supports:
//! - `--health` / `--version`: capability probe
//! - `--serve`: persistent NDJSON stdio daemon (eliminates subprocess cold-start latency)
//! - default one-shot mode: single JSON request from stdin -> JSON response to stdout

mod chart;
mod guide;
mod json;
mod outline;
mod scanner;
mod text;

use std::collections::HashSet;
use std::io::{self, BufRead, Read, Write};
use std::path::Path;

use json::{obj, Value};
use text::{DecodeError, GrepTarget};

const VERSION: &str = env!("CARGO_PKG_VERSION");

fn handle_request(req: &Value) -> Value {
    let op = match req.get("op").and_then(Value::as_str) {
        Some(o) => o,
        None => return err_val("Missing 'op' field"),
    };
    let args = req.get("args").unwrap_or(req);

    match op {
        "health" | "ping" => ok_val(obj(vec![
            ("version", Value::Str(VERSION.to_string())),
            ("engine", Value::Str("rust".to_string())),
            (
                "ops",
                Value::Array(vec![
                    Value::Str("read_text".to_string()),
                    Value::Str("search_text".to_string()),
                    Value::Str("search_units".to_string()),
                    Value::Str("grep_files".to_string()),
                    Value::Str("outline_text".to_string()),
                    Value::Str("scan_dir".to_string()),
                    Value::Str("estimate_tokens".to_string()),
                ]),
            ),
        ])),
        "read_text" => {
            let path = match args.get("path").and_then(Value::as_str) {
                Some(p) => Path::new(p),
                None => return err_val("Missing path"),
            };
            let start = args.get("start").and_then(Value::as_usize).unwrap_or(1);
            let count = args.get("count").and_then(Value::as_usize).unwrap_or(50);
            let max_chars = args
                .get("max_chars")
                .and_then(Value::as_usize)
                .unwrap_or(6000);
            let offset = args.get("offset").and_then(Value::as_usize).unwrap_or(0);
            let max_bytes = args
                .get("max_bytes")
                .and_then(Value::as_i64)
                .unwrap_or(100 * 1024 * 1024) as u64;
            match text::read_text_file(path, start, count, max_chars, offset, max_bytes) {
                Ok(v) => ok_val(v),
                Err(DecodeError::NonUtf8Fallback) => fallback_val("non_utf8"),
                Err(DecodeError::Io(e)) => err_val(&e),
            }
        }
        "search_units" => match text::segments::search(args) {
            Some(result) => ok_val(result),
            None => fallback_val("invalid_segment"),
        },
        "search_text" => {
            let path = match args.get("path").and_then(Value::as_str) {
                Some(p) => Path::new(p),
                None => return err_val("Missing path"),
            };
            let query = match args.get("query").and_then(Value::as_str) {
                Some(q) if !q.is_empty() => q,
                _ => return err_val("Missing query"),
            };
            let start = args.get("start").and_then(Value::as_usize).unwrap_or(1);
            let scan_units = args
                .get("scan_units")
                .and_then(Value::as_usize)
                .unwrap_or(200);
            let limit = args.get("limit").and_then(Value::as_usize).unwrap_or(10);
            let case_sensitive = args
                .get("case_sensitive")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let whole_word = args
                .get("whole_word")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let max_bytes = args
                .get("max_bytes")
                .and_then(Value::as_i64)
                .unwrap_or(100 * 1024 * 1024) as u64;
            match text::search_text_file(
                path,
                args.get("workspace_id")
                    .and_then(Value::as_str)
                    .unwrap_or(""),
                args.get("revision").and_then(Value::as_str).unwrap_or(""),
                query,
                start,
                scan_units,
                limit,
                case_sensitive,
                whole_word,
                max_bytes,
            ) {
                Ok(v) => ok_val(v),
                Err(DecodeError::NonUtf8Fallback) => fallback_val("non_utf8"),
                Err(DecodeError::Io(e)) => err_val(&e),
            }
        }
        "grep_files" => {
            let query = match args.get("query").and_then(Value::as_str) {
                Some(q) if !q.is_empty() => q,
                _ => return err_val("Missing query"),
            };
            let raw_files = match args.get("files").and_then(Value::as_array) {
                Some(a) => a,
                None => return err_val("Missing files array"),
            };
            let mut targets = Vec::with_capacity(raw_files.len());
            for item in raw_files {
                let file_id = item
                    .get("file_id")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let name = item
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let path = item
                    .get("path")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let revision = item
                    .get("revision")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                if !path.is_empty() {
                    targets.push(GrepTarget {
                        file_id,
                        name,
                        path,
                        revision,
                    });
                }
            }
            let max_hits = args.get("max_hits").and_then(Value::as_usize).unwrap_or(50);
            let max_per_file = args
                .get("max_per_file")
                .and_then(Value::as_usize)
                .unwrap_or(5);
            let context_lines = args
                .get("context_lines")
                .and_then(Value::as_usize)
                .unwrap_or(0)
                .min(3);
            let case_sensitive = args
                .get("case_sensitive")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let whole_word = args
                .get("whole_word")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let max_bytes = args
                .get("max_bytes")
                .and_then(Value::as_i64)
                .unwrap_or(100 * 1024 * 1024) as u64;
            ok_val(text::grep_files(
                &targets,
                args.get("workspace_id")
                    .and_then(Value::as_str)
                    .unwrap_or(""),
                query,
                max_hits,
                max_per_file,
                context_lines,
                case_sensitive,
                whole_word,
                max_bytes,
            ))
        }
        "outline_text" => {
            let path = match args.get("path").and_then(Value::as_str) {
                Some(p) => Path::new(p),
                None => return err_val("Missing path"),
            };
            let start = args.get("start").and_then(Value::as_usize).unwrap_or(1);
            let count = args.get("count").and_then(Value::as_usize).unwrap_or(40);
            let max_bytes = args
                .get("max_bytes")
                .and_then(Value::as_i64)
                .unwrap_or(100 * 1024 * 1024) as u64;
            match outline::outline_text_file(path, start, count, max_bytes) {
                Ok(v) => ok_val(v),
                Err(DecodeError::NonUtf8Fallback) => fallback_val("non_utf8"),
                Err(DecodeError::Io(e)) => err_val(&e),
            }
        }
        "scan_dir" => {
            let path = match args.get("path").and_then(Value::as_str) {
                Some(p) => Path::new(p),
                None => return err_val("Missing path"),
            };
            let cursor = args.get("cursor").and_then(Value::as_usize).unwrap_or(0);
            let limit = args.get("limit").and_then(Value::as_usize).unwrap_or(40);
            let scan_budget = args
                .get("scan_budget")
                .and_then(Value::as_usize)
                .unwrap_or(2000);
            let mut ignored = HashSet::new();
            if let Some(arr) = args.get("ignored").and_then(Value::as_array) {
                for v in arr {
                    if let Some(s) = v.as_str() {
                        ignored.insert(s.to_lowercase());
                    }
                }
            }
            match scanner::scan_directory(path, &ignored, cursor, limit, scan_budget) {
                Ok(v) => ok_val(v),
                Err(e) => err_val(&e),
            }
        }
        "estimate_tokens" => {
            let text = args.get("text").and_then(Value::as_str).unwrap_or("");
            ok_val(obj(vec![
                ("tokens", Value::Int(text::estimate_tokens(text) as i64)),
                ("engine", Value::Str("rust".to_string())),
            ]))
        }
        _ => err_val(&format!("Unknown operation: {}", op)),
    }
}

fn ok_val(result: Value) -> Value {
    obj(vec![("ok", Value::Bool(true)), ("result", result)])
}

fn fallback_val(reason: &str) -> Value {
    obj(vec![
        ("ok", Value::Bool(false)),
        ("fallback", Value::Str(reason.to_string())),
    ])
}

fn err_val(message: &str) -> Value {
    obj(vec![
        ("ok", Value::Bool(false)),
        ("error", Value::Str(message.to_string())),
    ])
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).map(String::as_str) == Some("--chart-parts") {
        // Narrow, bounded pipe from Word. No filesystem commands, filenames,
        // workbook expressions, or caller-supplied XML in this mode.
        let mut input = String::new();
        if io::stdin()
            .take(1024 * 1024 + 1)
            .read_to_string(&mut input)
            .is_ok()
            && input.len() <= 1024 * 1024
        {
            if let Some(parts) = json::parse(&input)
                .ok()
                .and_then(|data| chart::render(&data))
            {
                println!("{}", parts.to_json_string());
                return;
            }
        }
        std::process::exit(2);
    }
    if args.get(1).map(String::as_str) == Some("--build-guide") {
        return guide::build(io::stdin().lock(), io::stdout().lock()).expect("invalid guide");
    }
    if args.get(1).map(String::as_str) == Some("--guide-serve") {
        // Separate protocol: no general filesystem operations.
        return guide::serve(Path::new(&args[2])).expect("guide unavailable");
    }
    if args.iter().any(|a| a == "--version" || a == "--health") {
        let resp = handle_request(&obj(vec![("op", Value::Str("health".to_string()))]));
        println!("{}", resp.to_json_string());
        return;
    }

    if args.iter().any(|a| a == "--serve") {
        let stdin = io::stdin();
        let stdout = io::stdout();
        let mut out = io::BufWriter::new(stdout.lock());
        for line in stdin.lock().lines() {
            let line = match line {
                Ok(l) => l,
                Err(_) => break,
            };
            if line.trim().is_empty() {
                continue;
            }
            let reply = match json::parse(&line) {
                Ok(req) => handle_request(&req),
                Err(e) => err_val(&format!("Invalid JSON: {}", e)),
            };
            let _ = writeln!(out, "{}", reply.to_json_string());
            let _ = out.flush();
        }
        return;
    }

    // One-shot stdin -> stdout mode
    let mut buf = String::new();
    if io::stdin().read_to_string(&mut buf).is_err() {
        println!("{}", err_val("Failed to read stdin").to_json_string());
        return;
    }
    let reply = match json::parse(&buf) {
        Ok(req) => handle_request(&req),
        Err(e) => err_val(&format!("Invalid JSON: {}", e)),
    };
    println!("{}", reply.to_json_string());
}
