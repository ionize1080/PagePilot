//! Ephemeral workspace index for literal matching. Each hash bucket posts a
//! bitmap of 4 KiB blocks containing the UTF-8 trigram. Collisions only add
//! candidates. Every candidate is checked by the original literal matcher.
use super::{decode_file, DecodeError, LineUnits};
use std::{
    cell::RefCell,
    collections::VecDeque,
    path::{Path, PathBuf},
    rc::Rc,
    time::SystemTime,
};

const BLOCK: usize = 4096;
const BUCKETS: usize = 16384;
const LIMIT: usize = 32 * 1024 * 1024;

pub(super) fn bucket(b: &[u8]) -> usize {
    let v = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
    (v.wrapping_mul(0x9e3779b1) >> 18) as usize
}
struct Block {
    offset: usize,
    unit: usize,
    line: usize,
}
pub(super) struct Index {
    content: String,
    blocks: Vec<Block>,
    postings: Vec<u8>,
    pub units: usize,
}
impl Index {
    fn build(content: String) -> Self {
        let mut blocks = Vec::new();
        let mut postings = Vec::new();
        let mut units = 0;
        let mut offset = 0;
        for (line, s) in LineUnits::new(&content) {
            if blocks
                .last()
                .map_or(true, |b: &Block| offset - b.offset >= BLOCK)
            {
                if content.len() >= BLOCK * 2 && blocks.len() % 8 == 0 {
                    postings.resize(postings.len() + BUCKETS, 0u8);
                }
                blocks.push(Block {
                    offset,
                    line,
                    unit: units,
                });
            }
            if !postings.is_empty() {
                let id = blocks.len() - 1;
                let group = (id / 8) * BUCKETS;
                let mut add = |gram: &[u8]| postings[group + bucket(gram)] |= 1 << (id % 8);
                if s.is_ascii() {
                    for gram in s.as_bytes().windows(3) {
                        add(&[
                            gram[0].to_ascii_lowercase(),
                            gram[1].to_ascii_lowercase(),
                            gram[2].to_ascii_lowercase(),
                        ]);
                    }
                } else {
                    for gram in s.to_lowercase().as_bytes().windows(3) {
                        add(gram);
                    }
                }
            }
            units += 1;
            offset += s.len();
        }
        Self {
            content,
            blocks,
            postings,
            units,
        }
    }
    fn size(&self) -> usize {
        self.content.capacity()
            + self.postings.capacity()
            + self.blocks.capacity() * std::mem::size_of::<Block>()
    }
    // Unit boundaries, including 4096-character continuations, match workspace_read.
    pub fn candidates<'a>(
        &'a self,
        start: usize,
        end: usize,
        lower: &str,
        sensitive: bool,
    ) -> impl Iterator<Item = (usize, usize, &'a str)> + 'a {
        let mut grams = Vec::new();
        if !self.postings.is_empty() && (!sensitive || lower.is_ascii()) {
            grams.extend(lower.as_bytes().windows(3).map(bucket));
            grams.sort_unstable();
            grams.dedup();
        }
        let first = self
            .blocks
            .partition_point(|b| b.unit <= start)
            .saturating_sub(1);
        let last = self.blocks.partition_point(|b| b.unit < end).max(first);
        let mut mask = 0u8;
        (first..last)
            .filter(move |&i| {
                if i == first || i % 8 == 0 {
                    mask = 255;
                    for &gram in &grams {
                        mask &= self.postings[(i / 8) * BUCKETS + gram];
                        if mask == 0 {
                            break;
                        }
                    }
                }
                mask & (1 << (i % 8)) != 0
            })
            .flat_map(move |i| {
                let block = &self.blocks[i];
                let until = self
                    .blocks
                    .get(i + 1)
                    .map_or(self.content.len(), |b| b.offset);
                let lines = LineUnits {
                    rest: &self.content[block.offset..until],
                    line: block.line,
                };
                (block.unit..)
                    .zip(lines)
                    .take_while(move |(u, _)| *u < end)
                    .filter_map(move |(u, (n, s))| (u >= start).then_some((u, n, s)))
            })
    }
}

struct Entry {
    path: PathBuf,
    revision: String,
    change: i64,
    modified: SystemTime,
    length: u64,
    index: Rc<Index>,
}
#[derive(Default)]
struct Cache {
    workspace: String,
    entries: VecDeque<Entry>,
    bytes: usize,
}
thread_local! {static CACHE:RefCell<Cache>=RefCell::new(Cache::default());}

// The creation timestamp in Windows stat() is not an edit generation.
// A writer may also restore LastWriteTime. Never serve an old posting
// when the volume cannot supply a change timestamp.
#[cfg(windows)]
fn generation(path: &Path) -> Option<i64> {
    use std::os::windows::io::AsRawHandle;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetFileInformationByHandleEx(
            handle: *mut std::ffi::c_void,
            class: i32,
            out: *mut std::ffi::c_void,
            size: u32,
        ) -> i32;
    }
    let file = std::fs::File::open(path).ok()?;
    // FILE_BASIC_INFO: four LARGE_INTEGER timestamps, attributes and padding.
    let mut info = [0i64; 5];
    let ok = unsafe {
        GetFileInformationByHandleEx(
            file.as_raw_handle(),
            0,
            info.as_mut_ptr().cast(),
            std::mem::size_of_val(&info) as u32,
        )
    };
    (ok != 0 && info[3] != 0).then_some(info[3])
}

#[cfg(unix)]
fn generation(path: &Path) -> Option<i64> {
    use std::os::unix::fs::MetadataExt;
    let meta = path.metadata().ok()?;
    meta.ctime()
        .checked_mul(1_000_000_000)?
        .checked_add(meta.ctime_nsec())
}

#[cfg(not(any(windows, unix)))]
fn generation(_: &Path) -> Option<i64> {
    None
}

pub(super) fn load(
    path: &Path,
    workspace: &str,
    revision: &str,
    max_bytes: u64,
) -> Result<Rc<Index>, DecodeError> {
    // The bridge validates grants before entry and before returning a hit.
    // Never reuse an unversioned input, a different workspace or a stale file.
    let metadata = path
        .metadata()
        .map_err(|e| DecodeError::Io(e.to_string()))?;
    let length = metadata.len();
    if length > max_bytes.min(32 * 1024 * 1024) {
        return Err(DecodeError::NonUtf8Fallback);
    }
    let modified = metadata
        .modified()
        .map_err(|e| DecodeError::Io(e.to_string()))?;
    let change = generation(path);
    CACHE.with(|cell| {
        let mut cache = cell.borrow_mut();
        if cache.workspace != workspace {
            *cache = Cache {
                workspace: workspace.to_owned(),
                ..Cache::default()
            };
        }
        if let Some(pos) = cache.entries.iter().position(|e| e.path == path) {
            let e = cache.entries.remove(pos).unwrap();
            if e.revision == revision
                && e.modified == modified
                && e.length == length
                && Some(e.change) == change
            {
                let result = e.index.clone();
                cache.entries.push_front(e);
                return Ok(result);
            }
            cache.bytes -= e.index.size();
        }
        let index = Rc::new(Index::build(decode_file(path, max_bytes)?.0));
        let bytes = index.size();
        if let Some(change) =
            change.filter(|_| !workspace.is_empty() && !revision.is_empty() && bytes <= LIMIT)
        {
            if generation(path) != Some(change) {
                return Err(DecodeError::Io("File changed during indexing".to_string()));
            }
            while cache.entries.len() >= 512 || cache.bytes + bytes > LIMIT {
                cache.bytes -= cache.entries.pop_back().unwrap().index.size();
            }
            cache.bytes += bytes;
            cache.entries.push_front(Entry {
                path: path.to_owned(),
                revision: revision.to_owned(),
                change,
                modified,
                length,
                index: index.clone(),
            });
        }
        Ok(index)
    })
}
