//! Directory pagination. Revision stamps are issued only by the Python grant layer
//! (no symlinks, no hidden/system files, ignored build/VCS dirs, deterministic sorting).

use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::time::Instant;

use crate::json::{obj, Value};
#[cfg(windows)]
fn is_hidden_or_system(meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    (meta.file_attributes() & (6 | 0x400)) != 0
}

#[cfg(not(windows))]
fn is_hidden_or_system(_meta: &fs::Metadata) -> bool {
    false
}

/// Fast single-directory scan with global alphabetical stability (folders first, case-insensitive name).
pub fn scan_directory(
    folder: &Path,
    ignored: &HashSet<String>,
    cursor: usize,
    limit: usize,
    scan_budget: usize,
) -> Result<Value, String> {
    let started = Instant::now();
    let rd = fs::read_dir(folder).map_err(|e| e.to_string())?;
    let mut rows: Vec<(bool, String, String, u64)> = Vec::new();
    let mut scanned = 0usize;
    let mut limit_reached = false;

    for item in rd {
        if scanned >= scan_budget.min(100_000) {
            limit_reached = true;
            break;
        }
        if started.elapsed().as_millis() >= 1800 {
            limit_reached = true;
            break;
        }
        let entry = match item {
            Ok(e) => e,
            Err(_) => continue,
        };
        scanned += 1;
        let name = match entry.file_name().into_string() {
            Ok(n) => n,
            Err(_) => continue,
        };
        if name.starts_with('.') || name.starts_with("~$") || ignored.contains(&name.to_lowercase())
        {
            continue;
        }
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        // DirEntry::metadata never follows symlinks. Windows junctions
        // and other reparse points are filtered independently.
        if meta.file_type().is_symlink()
            || is_hidden_or_system(&meta)
            || !(meta.is_file() || meta.is_dir())
        {
            continue;
        }
        let is_dir = meta.is_dir();
        let size = if is_dir { 0 } else { meta.len() };
        let lower = name.to_lowercase();
        rows.push((!is_dir, lower, name, size));
    }

    // Global deterministic sort: folders first, then case-insensitive filename.
    rows.sort_by(|a, b| {
        a.0.cmp(&b.0)
            .then_with(|| a.1.cmp(&b.1))
            .then_with(|| a.2.cmp(&b.2))
    });

    let total = rows.len();
    let slice_start = cursor.min(total);
    let slice_end = (slice_start + limit).min(total);
    let next_cursor = if slice_end < total {
        Some(Value::Int(slice_end as i64))
    } else {
        None
    };

    let entries: Vec<Value> = rows[slice_start..slice_end]
        .iter()
        .map(|(is_file, _, name, size)| {
            obj(vec![
                ("name", Value::Str(name.clone())),
                (
                    "kind",
                    Value::Str(if *is_file { "file" } else { "folder" }.to_string()),
                ),
                ("size", Value::Int(*size as i64)),
            ])
        })
        .collect();

    Ok(obj(vec![
        ("entries", Value::Array(entries)),
        ("total", Value::Int(total as i64)),
        ("scanned", Value::Int(scanned as i64)),
        ("next_cursor", next_cursor.unwrap_or(Value::Null)),
        ("directory_limit_reached", Value::Bool(limit_reached)),
        (
            "elapsed_ms",
            Value::Int(started.elapsed().as_millis() as i64),
        ),
        ("engine", Value::Str("rust".to_string())),
    ]))
}
