//! Build one native DrawingML chart and a matching SpreadsheetML data sheet.
//! Both parts use the same validated, literal series. Word handles styles and
//! secondary axes after insertion. No Excel automation needed.
use crate::json::{obj, Value};
use std::fmt::Write;

fn literal(v: &Value) -> Option<String> {
    let s = v.as_str()?;
    if s.trim().is_empty()
        || s.chars().count() > 80
        || s.trim_start().starts_with(['=', '+', '-', '@'])
        || s.chars()
            .any(|c| c.is_control() || matches!(c, '\u{fffe}' | '\u{ffff}'))
    {
        return None;
    }
    Some(
        s.replace('&', "&amp;")
            .replace('<', "&lt;")
            .replace('>', "&gt;"),
    )
}
fn number(v: &Value) -> Option<String> {
    match v {
        Value::Int(n) => Some(n.to_string()),
        Value::Float(n) if n.abs() <= 1e100 => Some(n.to_string()),
        _ => None,
    }
}
fn data_ref(out: &mut String, tag: &str, col: char, values: &[String], numeric: bool) {
    let kind = if numeric { "num" } else { "str" };
    let formula = if tag == "tx" {
        format!("Data!${col}$1")
    } else {
        format!("Data!${col}$2:${col}${}", values.len() + 1)
    };
    write!(
        out,
        "<c:{tag}><c:{kind}Ref><c:f>{formula}</c:f><c:{kind}Cache>"
    )
    .unwrap();
    if numeric {
        out.push_str("<c:formatCode>General</c:formatCode>");
    }
    write!(out, "<c:ptCount val=\"{}\"/>", values.len()).unwrap();
    for (i, v) in values.iter().enumerate() {
        write!(out, "<c:pt idx=\"{i}\"><c:v>{v}</c:v></c:pt>").unwrap();
    }
    write!(out, "</c:{kind}Cache></c:{kind}Ref></c:{tag}>").unwrap();
}
fn cell(sheet: &mut String, col: char, row: usize, value: &str, numeric: bool) {
    if numeric {
        write!(sheet, "<c r=\"{col}{row}\"><v>{value}</v></c>").unwrap();
    } else {
        write!(sheet,"<c r=\"{col}{row}\" t=\"inlineStr\"><is><t xml:space=\"preserve\">{value}</t></is></c>").unwrap();
    }
}
pub fn render(args: &Value) -> Option<Value> {
    let kind = args.get("kind")?.as_str()?;
    let scatter = kind == "scatter";
    let circular = matches!(kind, "pie" | "doughnut");
    let chart_type = match kind {
        "pie" => "pieChart",
        "doughnut" => "doughnutChart",
        "scatter" => "scatterChart",
        "column" | "bar" | "stacked_bar" | "stacked_column" | "combo" => "barChart",
        "area" => "areaChart",
        "line" => "lineChart",
        _ => return None,
    };
    let cats = args.get("categories")?.as_array()?;
    let names = args.get("names")?.as_array()?;
    let data = args.get("values")?.as_array()?;
    if !(1..=1024).contains(&cats.len())
        || !(1..=16).contains(&names.len())
        || names.len() != data.len()
        || kind == "pie" && names.len() != 1
        || kind == "combo" && names.len() < 2
    {
        return None;
    }
    let cats: Vec<_> = cats
        .iter()
        .map(if scatter { number } else { literal })
        .collect::<Option<_>>()?;
    let mut series = Vec::new();
    let mut chart = String::from(
        r#"<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout/>"#,
    );
    write!(chart, "<c:{chart_type}>").unwrap();
    match chart_type {
        "barChart" => {
            let dir = if kind.ends_with("bar") { "bar" } else { "col" };
            let group = if kind.starts_with("stacked") {
                "stacked"
            } else {
                "clustered"
            };
            write!(
                chart,
                r#"<c:barDir val="{dir}"/><c:grouping val="{group}"/>"#
            )
            .unwrap();
        }
        "areaChart" | "lineChart" => chart.push_str(r#"<c:grouping val="standard"/>"#),
        "scatterChart" => chart.push_str(r#"<c:scatterStyle val="marker"/>"#),
        _ => chart.push_str(r#"<c:varyColors val="1"/>"#),
    }
    let mut sheet = String::from(
        r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1">"#,
    );
    for (i, v) in names.iter().enumerate() {
        let name = literal(v)?;
        let col = (b'B' + i as u8) as char;
        let row = data[i].as_array()?;
        if row.len() != cats.len() {
            return None;
        }
        let values: Vec<_> = row.iter().map(number).collect::<Option<_>>()?;
        cell(&mut sheet, col, 1, &name, false);
        write!(chart, r#"<c:ser><c:idx val="{i}"/><c:order val="{i}"/>"#).unwrap();
        data_ref(&mut chart, "tx", col, &[name], false);
        if scatter {
            chart.push_str(r#"<c:spPr><a:ln><a:noFill/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="6"/></c:marker>"#);
        }
        if kind == "line" {
            chart.push_str(r#"<c:marker><c:symbol val="none"/></c:marker>"#);
        }
        data_ref(
            &mut chart,
            if scatter { "xVal" } else { "cat" },
            'A',
            &cats,
            scatter,
        );
        data_ref(
            &mut chart,
            if scatter { "yVal" } else { "val" },
            col,
            &values,
            true,
        );
        chart.push_str("</c:ser>");
        series.push((col, values));
    }
    sheet.push_str("</row>");
    for (i, cat) in cats.iter().enumerate() {
        let row = i + 2;
        write!(sheet, r#"<row r="{row}">"#).unwrap();
        cell(&mut sheet, 'A', row, cat, scatter);
        for (col, values) in &series {
            cell(&mut sheet, *col, row, &values[i], true);
        }
        sheet.push_str("</row>");
    }
    sheet.push_str("</sheetData></worksheet>");
    if kind == "doughnut" {
        chart.push_str(r#"<c:holeSize val="50"/>"#);
    }
    if kind.starts_with("stacked") {
        chart.push_str(r#"<c:overlap val="100"/>"#);
    }
    if !circular {
        chart.push_str(r#"<c:axId val="101"/><c:axId val="102"/>"#);
    }
    write!(chart, "</c:{chart_type}>").unwrap();
    if !circular {
        let bar = kind.ends_with("bar");
        for (id, cross, pos) in [
            (101, 102, if bar { "l" } else { "b" }),
            (102, 101, if bar { "b" } else { "l" }),
        ] {
            let tag = if id == 101 && !scatter {
                "catAx"
            } else {
                "valAx"
            };
            write!(chart,r#"<c:{tag}><c:axId val="{id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="{pos}"/>"#).unwrap();
            if id == 102 {
                chart.push_str("<c:majorGridlines/>");
            }
            write!(chart,r#"<c:tickLblPos val="nextTo"/><c:crossAx val="{cross}"/><c:crosses val="autoZero"/></c:{tag}>"#).unwrap();
        }
    }
    chart.push_str(r#"</c:plotArea><c:plotVisOnly val="1"/></c:chart><c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData></c:chartSpace>"#);
    Some(obj(vec![
        ("chart", Value::Str(chart)),
        ("worksheet", Value::Str(sheet)),
    ]))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shared_literals_and_references() {
        let input = r#"{"kind":"column","names":["A&B"],"categories":["<Year>","年度"],"values":[[1.5,0]]}"#;
        let parts = render(&crate::json::parse(input).unwrap()).unwrap();
        for key in ["chart", "worksheet"] {
            let xml = parts.get(key).unwrap().as_str().unwrap();
            for text in ["A&amp;B", "&lt;Year&gt;", "年度", ">1.5<"] {
                assert!(xml.contains(text));
            }
        }
        assert!(parts
            .get("chart")
            .unwrap()
            .as_str()
            .unwrap()
            .contains("Data!$B$2:$B$3"));
        for bad in [
            input.replace("A&B", "=cmd"),
            input.replace("1.5,0", "0"),
            input.replace("column", "scatter"),
            input.replace("column", "combo"),
        ] {
            assert!(render(&crate::json::parse(&bad).unwrap()).is_none());
        }
    }
}
