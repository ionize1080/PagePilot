//! Skip complete plain XLSX rows before a requested preview. No extraction,
//! file I/O or cell conversion here. Unknown syntax and shared formulas
//! must remain in the XML reader's input.
fn end_tag(data: &[u8], start: usize) -> Option<usize> {
    let tail = data.get(start..)?;
    let end = tail.iter().position(|&b| b == b'>' || b == b'<')?;
    if tail[end] != b'>'
        || end > 1024
        || tail[..end].contains(&b'\'')
        || tail[..end].iter().filter(|&&b| b == b'"').count() % 2 != 0
    {
        return None;
    }
    Some(start + end + 1)
}

fn row(input: &[u8], previous: u32, target: u32) -> Option<(usize, u32)> {
    let digits = input.strip_prefix(b"<row r=\"")?;
    let stop = digits.iter().take(8).position(|&c| c == b'"')?;
    if stop == 0 || !digits[..stop].iter().all(u8::is_ascii_digit) {
        return None;
    }
    let number = digits[..stop]
        .iter()
        .fold(0u32, |n, c| n * 10 + u32::from(*c - b'0'));
    if number <= previous || number >= target {
        return None;
    }
    let mut at = end_tag(input, 8 + stop + 1)?;
    if input[at - 2] == b'/' {
        return Some((at, number));
    }
    while input[at..].starts_with(b"<c ") {
        at = end_tag(input, at + 3)?;
        if input[at - 2] == b'/' {
            continue;
        }
        if input[at..].starts_with(b"<v>") {
            at += 3;
            let n = input[at..]
                .iter()
                .position(|b| !matches!(b, b'0'..=b'9' | b'.' | b'e' | b'E' | b'+' | b'-'))?;
            at += n;
            if !input[at..].starts_with(b"</v>") {
                return None;
            }
            at += 4;
        }
        if !input[at..].starts_with(b"</c>") {
            return None;
        }
        at += 4;
    }
    input[at..]
        .starts_with(b"</row>")
        .then_some((at + 6, number))
}

fn skip(data: &[u8], mut previous: u32, target: u32) -> (usize, u32) {
    let mut at = 0;
    while let Some((count, number)) = row(&data[at..], previous, target) {
        previous = number;
        at += count;
    }
    (at, previous)
}

/// # Safety
/// data points to len readable bytes for this call. last points to an
/// aligned, separate, writable u32. Neither pointer is retained.
#[no_mangle]
pub unsafe extern "C" fn pp_sheet_skip_v1(
    data: *const u8,
    len: usize,
    previous: u32,
    target: u32,
    last: *mut u32,
) -> usize {
    if data.is_null()
        || last.is_null()
        || len > 2 * 1024 * 1024
        || target > 1_048_576
        || previous >= target
    {
        return 0;
    }
    let (used, index) = skip(std::slice::from_raw_parts(data, len), previous, target);
    *last = index;
    used
}

#[cfg(test)]
mod tests {
    use super::skip;
    #[test]
    fn skip_complete_prefix_only() {
        let row = br#"<row r="3"><c r="A3" t="n"><v>3.14E+3</v></c></row>"#;
        for n in 0..row.len() {
            assert_eq!(skip(&row[..n], 1, 7), (0, 1));
        }
        assert_eq!(skip(row, 1, 7), (row.len(), 3));
        assert_eq!(skip(row, 1, 3), (0, 1));
        assert_eq!(skip(row, 4, 7), (0, 4));
        for complex in [
            br#"<row r="4"><c r="B4"><f t="shared">A4</f></c></row>"#.as_slice(),
            br#"<row r="4"><!-- x --></row>"#,
            br#"<row r="4"><c r="B4"><is><t>abc</t></is></c></row>"#,
        ] {
            assert_eq!(
                skip(&[row.as_slice(), complex].concat(), 1, 9),
                (row.len(), 3)
            );
        }
    }
}
