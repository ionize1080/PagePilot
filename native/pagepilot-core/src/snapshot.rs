//! Flat OPC hints for the Word host. Reads a pinned UTF-16 string for the
//! duration of one call. No paths, retained pointers, document state or I/O.
//! Only whole independent parts and groups of complete paragraphs are eligible.
//! The host still compares the original code units and hashes the entire
//! normalized result. Unknown layouts fall back to the full parser.
const PACKAGE: &[u8] =
    br#"<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage">"#;
const PART: &[u8] = br#"<pkg:part pkg:name=""#;
const END: &[u8] = b"</pkg:part>";
const CLOSE: &[u8] = b"</pkg:package>";
const BODY: &[u8] = b"<w:body>";
const LIMIT: usize = 12 * 1024 * 1024;

#[cfg(windows)]
mod merge;
mod sheet;

fn at(data: &[u16], pos: usize, token: &[u8]) -> bool {
    data.get(pos..pos + token.len())
        .is_some_and(|s| s.iter().zip(token).all(|(&x, &y)| x == u16::from(y)))
}
fn find(data: &[u16], pos: usize, token: &[u8]) -> Option<usize> {
    (pos..data.len()).find(|&i| data[i] == u16::from(token[0]) && at(data, i, token))
}
fn paragraph(data: &[u16], pos: usize) -> bool {
    at(data, pos, b"<w:p ") || at(data, pos, b"<w:p>")
}
// All groups start at the first direct child of w:body. Stop at a table,
// text box, self-closing paragraph, wrapper or other uncertain boundary.
fn groups(data: &[u16], mut pos: usize, end: usize, out: &mut Vec<(usize, usize, usize)>) {
    let Some(body) = find(&data[..end], pos, BODY) else {
        return;
    };
    pos = body + BODY.len();
    let start = pos;
    let mut left = pos;
    let mut count = 0;
    while pos < end && paragraph(data, pos) {
        let Some(open) = find(&data[..end], pos, b">") else {
            return;
        };
        if data[open - 1] == 47 {
            return;
        }
        let mut next = open + 1;
        loop {
            let Some(tag) = find(&data[..end], next, b"<") else {
                return;
            };
            if paragraph(data, tag) || at(data, tag, b"<w:p/") || at(data, tag, b"</w:body>") {
                return;
            }
            if at(data, tag, b"</w:p>") {
                pos = tag + 6;
                break;
            }
            next = tag + 1;
        }
        count += 1;
        if count % 128 == 0 {
            out.push((left, pos, start));
            left = pos;
        }
    }
}
fn blocks(data: &[u16]) -> Option<Vec<(usize, usize, usize)>> {
    if data.len() > LIMIT || find(data, 0, b"<!").is_some() {
        return None;
    }
    let mut pos = find(data, 0, PACKAGE)? + PACKAGE.len();
    let mut out = Vec::new();
    if pos > 512 || find(data, pos, b"<?").is_some() {
        return None;
    }
    while at(data, pos, PART) {
        let name = pos + PART.len();
        let stop = find(data, name, b"\"")?;
        let last = find(data, stop, END)?;
        if find(&data[..last], stop, b"<pkg:part").is_some() {
            return None;
        }
        let end = last + END.len();
        // Do not split related workbooks and chart relationships. Their
        // normalization has a shared byte budget and must run together.
        if at(data, name, b"/word/document.xml\"") && end - pos >= 65536 {
            groups(data, stop, last, &mut out);
        } else if [
            b"/word/styles".as_slice(),
            b"/word/media/",
            b"/word/theme/",
            b"/word/fontTable.xml\"",
            b"/word/settings.xml\"",
            b"/word/charts/chart",
            b"/word/numbering.xml\"",
            b"/word/header",
            b"/word/footer",
        ]
        .iter()
        .any(|n| at(data, name, n))
            && end - pos > 512
        {
            out.push((pos, end, 0));
        }
        pos = end;
        if out.len() > 8192 {
            return None;
        }
    }
    if pos + CLOSE.len() != data.len() || !at(data, pos, CLOSE) {
        return None;
    }
    Some(out)
}

/// # Safety
/// Input points to len UTF-16 units. Output is a separate aligned i32 array
/// of capacity elements. Both are pinned by the managed caller for this call.
#[no_mangle]
pub unsafe extern "C" fn pp_snapshot_blocks_v1(
    input: *const u16,
    len: i32,
    output: *mut i32,
    capacity: i32,
) -> i32 {
    if input.is_null()
        || output.is_null()
        || len <= 0
        || len as usize > LIMIT
        || !(3..=24576).contains(&capacity)
    {
        return -1;
    }
    let data = std::slice::from_raw_parts(input, len as usize);
    let Some(spans) = blocks(data) else { return -1 };
    if spans.len() * 3 > capacity as usize {
        return -1;
    }
    let dest = std::slice::from_raw_parts_mut(output, capacity as usize);
    for (d, &(left, right, body)) in dest.chunks_exact_mut(3).zip(&spans) {
        d.copy_from_slice(&[left as i32, right as i32, body as i32]);
    }
    spans.len() as i32
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn complete_groups_only() {
        let body = format!(
            "{}<w:tbl/>",
            format!("<w:p><w:r><w:t>{}</w:t></w:r></w:p>", "字".repeat(250)).repeat(300)
        );
        let raw = format!(
            "{}{}{}{}{}{}",
            std::str::from_utf8(PACKAGE).unwrap(),
            std::str::from_utf8(PART).unwrap(),
            "/word/document.xml\"><w:body>",
            body,
            "</w:body></pkg:part>",
            std::str::from_utf8(CLOSE).unwrap()
        );
        let src = raw.encode_utf16().collect::<Vec<_>>();
        let spans = blocks(&src).unwrap();
        assert_eq!(spans.len(), 2);
        assert_eq!(spans[0].1, spans[1].0);
        assert!(blocks(&src[..src.len() - 1]).is_none());
        assert!(blocks(
            &raw.replace("<w:tbl/>", "<!--unsafe-->")
                .encode_utf16()
                .collect::<Vec<_>>()
        )
        .is_none());
    }
}
