//! Re-read a closed merge input into the bridge's bounded buffer. Each
//! successful call transfers one non-inheritable Windows handle to the
//! caller. Deny replacement and writing until publication finishes.
use std::{
    ffi::OsString,
    fs::OpenOptions,
    io::Read,
    os::windows::{
        ffi::OsStringExt,
        fs::{MetadataExt, OpenOptionsExt},
        io::IntoRawHandle,
    },
};

/// # Safety
/// path has n UTF-16 units, output has size writable bytes. Neither buffer
/// overlaps or moves during the call. A positive handle must be closed
/// exactly once by the caller, even on verification failure.
#[no_mangle]
pub unsafe extern "C" fn pp_merge_hold_v1(
    path: *const u16,
    n: usize,
    output: *mut u8,
    size: usize,
) -> isize {
    if path.is_null()
        || output.is_null()
        || !(1..=32767).contains(&n)
        || !(1..=104_857_600).contains(&size)
    {
        return -1;
    }
    let name = OsString::from_wide(std::slice::from_raw_parts(path, n));
    let Ok(mut file) = OpenOptions::new()
        .read(true)
        .share_mode(1) // FILE_SHARE_READ
        .custom_flags(0x00200000 | 0x08000000) // OPEN_REPARSE_POINT | SEQUENTIAL_SCAN
        .open(name)
    else {
        return -1;
    };
    let Ok(meta) = file.metadata() else { return -1 };
    if !meta.is_file() || meta.file_attributes() & 0x400 != 0 || meta.len() != size as u64 {
        return -2;
    }
    if file
        .read_exact(std::slice::from_raw_parts_mut(output, size))
        .is_err()
    {
        return -1;
    }
    file.into_raw_handle() as isize
}
