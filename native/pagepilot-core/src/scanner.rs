//! High-speed directory scanner & revision stamper with strict security boundaries
//! (no symlinks, no hidden/system files, ignored build/VCS dirs, deterministic sorting).

use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::time::Instant;

use crate::json::{obj, Value};
use crate::sha256::sha256_hex;

#[cfg(unix)]
fn stat_revision(meta: &fs::Metadata) -> String {
    use std::os::unix::fs::MetadataExt;
    let payload = format!(
        "{}:{}:{}:{}",
        meta.size(),
        meta.mtime() as i128 * 1_000_000_000 + meta.mtime_nsec() as i128,
        meta.ctime() as i128 * 1_000_000_000 + meta.ctime_nsec() as i128,
        meta.ino()
    );
    sha256_hex(payload.as_bytes())[..24].to_string()
}

#[cfg(windows)]
fn stat_revision(meta: &fs::Metadata) -> String {
    use std::os::windows::fs::MetadataExt;
    use std::time::UNIX_EPOCH;
    let mtime_ns = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let ctime_ns = meta
        .created()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let payload = format!("{}:{}:{}:0", meta.file_size(), mtime_ns, ctime_ns);
    sha256_hex(payload.as_bytes())[..24].to_string()
}

#[cfg(not(any(unix, windows)))]
fn stat_revision(meta: &fs::Metadata) -> String {
    use std::time::UNIX_EPOCH;
    let mtime_ns = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let payload = format!("{}:{}:0:0", meta.len(), mtime_ns);
    sha256_hex(payload.as_bytes())[..24].to_string()
}

#[cfg(windows)]
fn is_hidden_or_system(meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    (meta.file_attributes() & 6) != 0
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
    let mut rows: Vec<(bool, String, String, u64, String)> = Vec::new();
    let mut scanned = 0usize;
    let mut limit_reached = false;

    for item in rd {
        if rows.len() >= 100_000 {
            limit_reached = true;
            break;
        }
        if scanned >= scan_budget.max(limit + cursor) && started.elapsed().as_millis() >= 1800 {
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
        if name.starts_with('.') || name.starts_with("~$") || ignored.contains(&name) {
            continue;
        }
        let meta = match entry.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let symlink_meta = match fs::symlink_metadata(entry.path()) {
            Ok(m) => m,
            Err(_) => continue,
        };
        if symlink_meta.file_type().is_symlink() || is_hidden_or_system(&meta) {
            continue;
        }
        let is_dir = meta.is_dir();
        let size = if is_dir { 0 } else { meta.len() };
        let rev = stat_revision(&meta);
        let lower = name.to_lowercase();
        rows.push((!is_dir, lower, name, size, rev));
    }

    // Global deterministic sort: folders first, then case-insensitive filename.
    rows.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)).then_with(|| a.2.cmp(&b.2)));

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
        .map(|(is_file, _, name, size, rev)| {
            obj(vec![
                ("name", Value::Str(name.clone())),
                (
                    "kind",
                    Value::Str(if *is_file { "file" } else { "folder" }.to_string()),
                ),
                ("size", Value::Int(*size as i64)),
                ("revision", Value::Str(rev.clone())),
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
