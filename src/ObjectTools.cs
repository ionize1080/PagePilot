using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Xml.Linq;
using System.IO;
using System.IO.Compression;
using System.Text.RegularExpressions;
namespace PagePilot {
 // Explicit, sparse property edits. Never exposes arbitrary COM invocation or OLE activation.
 internal static class ObjectTools {
  sealed class Ticket {
   internal object Doc,Value;
   internal string Kind,ReferenceHash;
   internal System.Threading.Tasks.Task<string> Digest;
   internal string Hash=>Digest.Status==System.Threading.Tasks.TaskStatus.RanToCompletion?Digest.Result:
    throw new InvalidOperationException("对象句柄失效：校验未完成，请重新枚举。");
  }
  static readonly Dictionary<string,Ticket> tickets=new Dictionary<string,Ticket>();
  static readonly Dictionary<string,string[]> properties=new Dictionary<string,string[]> {
   {"section",new[]{"PageSetup.Orientation","PageSetup.PageWidth","PageSetup.PageHeight","PageSetup.TopMargin","PageSetup.BottomMargin","PageSetup.LeftMargin","PageSetup.RightMargin","PageSetup.HeaderDistance","PageSetup.FooterDistance","PageSetup.Gutter","PageSetup.SectionStart","PageSetup.DifferentFirstPageHeaderFooter","PageSetup.OddAndEvenPagesHeaderFooter","PageSetup.VerticalAlignment","PageSetup.TextColumns.Spacing","PageSetup.TextColumns.EvenlySpaced"}},
   {"header",new[]{"LinkToPrevious","Exists","PageNumbers.RestartNumberingAtSection","PageNumbers.StartingNumber","PageNumbers.NumberStyle"}},
   {"footer",new[]{"LinkToPrevious","Exists","PageNumbers.RestartNumberingAtSection","PageNumbers.StartingNumber","PageNumbers.NumberStyle"}},
   {"table",new[]{"Title","Descr","AllowAutoFit","TopPadding","BottomPadding","LeftPadding","RightPadding","Spacing","Rows.Alignment","Rows.AllowBreakAcrossPages","Rows.Height","Rows.HeightRule","Rows.HeadingFormat","Borders.Enable"}},
   {"cell",new[]{"Width","Height","HeightRule","VerticalAlignment","TopPadding","BottomPadding","LeftPadding","RightPadding","FitText","WordWrap","Shading.BackgroundPatternColor"}},
   {"row",new[]{"Height","HeightRule","AllowBreakAcrossPages","HeadingFormat","Alignment","LeftIndent","SpaceBetweenColumns"}},
   {"column",new[]{"Width","PreferredWidth","PreferredWidthType"}},
   {"border",new[]{"LineStyle","LineWidth","Color","Visible"}},
   {"field",new[]{"Code.Text","Locked"}},
   {"bookmark",new string[0]},
   {"control",new[]{"Title","Tag","LockContents","LockContentControl","Checked","DateDisplayFormat","DateDisplayLocale","MultiLine","Color","Appearance"}},
   {"footnote",new string[0]}, {"endnote",new string[0]},
   {"toc",new[]{"UpperHeadingLevel","LowerHeadingLevel","UseHeadingStyles","UseOutlineLevels","UseHyperlinks","IncludePageNumbers","RightAlignPageNumbers","TabLeader"}},
   {"inline",new[]{"Width","Height","LockAspectRatio","AlternativeText","Title","ScaleWidth","ScaleHeight","PictureFormat.CropLeft","PictureFormat.CropRight","PictureFormat.CropTop","PictureFormat.CropBottom","PictureFormat.Brightness","PictureFormat.Contrast"}},
   {"shape",new[]{"Name","Width","Height","Left","Top","Rotation","LockAspectRatio","AlternativeText","Title","WrapFormat.Type","WrapFormat.DistanceTop","WrapFormat.DistanceBottom","WrapFormat.DistanceLeft","WrapFormat.DistanceRight","RelativeHorizontalPosition","RelativeVerticalPosition","LockAnchor","LayoutInCell","Line.Visible","Line.Weight","Line.ForeColor.RGB","Fill.Visible","Fill.ForeColor.RGB","TextFrame.MarginLeft","TextFrame.MarginRight","TextFrame.MarginTop","TextFrame.MarginBottom","PictureFormat.CropLeft","PictureFormat.CropRight","PictureFormat.CropTop","PictureFormat.CropBottom"}},
   {"smartart",Array.Empty<string>()},
   {"chart",new[]{"ChartType","HasTitle","ChartTitle.Text","HasLegend","Legend.Position","ChartStyle"}},
   {"ole",new[]{"AlternativeText","Width","Height","OLEFormat.IconLabel","LinkFormat.AutoUpdate","LinkFormat.Locked"}},
   {"equation",new[]{"Type","Justification"}},
   {"paragraph",new[]{"Format.LeftIndent","Format.RightIndent","Format.FirstLineIndent","Format.CharacterUnitFirstLineIndent","Range.Font.NameAscii","Range.Font.NameFarEast","Format.SpaceBefore","Format.SpaceAfter","Format.LineSpacingRule","Format.LineSpacing","Format.KeepWithNext","Format.KeepTogether","Format.PageBreakBefore","Format.WidowControl","Format.Alignment","OutlineLevel"}},
   {"style",new[]{"NameLocal","BaseStyle","NextParagraphStyle","AutomaticallyUpdate","Font.Name","Font.NameAscii","Font.NameFarEast","Font.Size","Font.Bold","Font.Italic","Font.Color","ParagraphFormat.LeftIndent","ParagraphFormat.RightIndent","ParagraphFormat.FirstLineIndent","ParagraphFormat.CharacterUnitFirstLineIndent","ParagraphFormat.SpaceBefore","ParagraphFormat.SpaceAfter","ParagraphFormat.LineSpacingRule","ParagraphFormat.LineSpacing","ParagraphFormat.Alignment"}},
   {"range",new[]{"Font.Name","Font.NameAscii","Font.NameFarEast","Font.Size","Font.Bold","Font.Italic","Font.Color","ParagraphFormat.Alignment","ParagraphFormat.LeftIndent","ParagraphFormat.RightIndent","ParagraphFormat.FirstLineIndent","ParagraphFormat.CharacterUnitFirstLineIndent"}}
  };
  static string S(Dictionary<string,object>a,string k,string d="")=>a.ContainsKey(k)?Convert.ToString(a[k],CultureInfo.InvariantCulture):d;
  static int I(Dictionary<string,object>a,string k,int d=0){
   if(!a.TryGetValue(k,out object raw))return d;
   if(raw is int n)return n;
   if(raw is string text&&int.TryParse(text,NumberStyles.Integer,CultureInfo.InvariantCulture,out int value))return value;
   throw new ArgumentException(k+" 需要整数索引，请使用 scope 中从 1 开始的序号，句柄仅用于编辑。");
  }
  static Dictionary<string,object> D(Dictionary<string,object>a,string k)=>a.ContainsKey(k)&&a[k]!=null?(Dictionary<string,object>)a[k]:new Dictionary<string,object>();
  // With a live chart, Word asks Excel to repackage its sheet during
  // WordOpenXML. Every second, even with no edit, docProps/core.xml changes.
  // Bind every actual entry and its name, ignoring only the export time.
  // Unknown or oversized packages retain the exact original bytes.
  static void NormalizeChartTimes(XDocument xml){
   XNamespace pkg="http://schemas.microsoft.com/office/2006/xmlPackage";
   XNamespace rel="http://schemas.openxmlformats.org/package/2006/relationships";
   var charts=new HashSet<string>(xml.Root.Elements(pkg+"part")
    .Where(x=>((string)x.Attribute(pkg+"name")??"").StartsWith("/word/charts/_rels/",StringComparison.Ordinal))
    .Descendants(rel+"Relationship")
    .Where(x=>(string)x.Attribute("Type")=="http://schemas.openxmlformats.org/officeDocument/2006/relationships/package"&&
              ((string)x.Attribute("Target")??"").StartsWith("../embeddings/",StringComparison.Ordinal)&&
              (string)x.Attribute("TargetMode")!="External")
    .Select(x=>"/word/"+((string)x.Attribute("Target")).Substring(3)));
   if(charts.Count==0)return;
   int remaining=16*1024*1024;
   foreach(var part in xml.Root.Elements(pkg+"part")){
    if(!charts.Contains((string)part.Attribute(pkg+"name"))||
       (string)part.Attribute(pkg+"contentType")!="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")continue;
    var data=part.Element(pkg+"binaryData");
    if(data==null||data.Value.Length>remaining)continue;
    try{
     byte[] bytes=Convert.FromBase64String(data.Value);
     remaining-=bytes.Length;
     using(var archive=new ZipArchive(new MemoryStream(bytes,false),ZipArchiveMode.Read)){
      if(archive.Entries.Count>128||archive.GetEntry("xl/workbook.xml")==null)continue;
      var stamp=archive.GetEntry("docProps/core.xml");
      if(stamp==null||stamp.Length>32768)continue;
      using(var sha=SHA256.Create())
      using(var parts=new MemoryStream())
      using(var writer=new BinaryWriter(parts,Encoding.UTF8,true)){
       foreach(var entry in archive.Entries){
        if(entry.Length>remaining)throw new InvalidDataException();
        remaining-=(int)entry.Length;
        byte[] content=new byte[(int)entry.Length];
        using(var input=entry.Open()){
         for(int offset=0;offset<content.Length;){
          int read=input.Read(content,offset,content.Length-offset);
          if(read==0)throw new InvalidDataException();
          offset+=read;
         }
         if(input.ReadByte()!=-1)throw new InvalidDataException();
        }
        if(entry==stamp){
         string value=new UTF8Encoding(false,true).GetString(content);
         content=Encoding.UTF8.GetBytes(Regex.Replace(value,
          @"(<dcterms:modified xsi:type=""dcterms:W3CDTF"">)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ(</dcterms:modified>)","$1$2"));
        }
        writer.Write(entry.FullName);writer.Write(sha.ComputeHash(content));
       }
       writer.Flush();data.Value="chart:"+Convert.ToBase64String(sha.ComputeHash(parts.ToArray()));
      }
     }
    }catch(Exception e)when(e is InvalidDataException||e is IOException||e is FormatException||e is ArgumentException||e is NotSupportedException){}
   }
  }
  internal static string FlatOpc(dynamic doc){
   // Repackaging an internal chart can briefly make WordOpenXML unavailable.
   // Retry this read only. Never substitute a text digest or the disk copy.
   for(int attempt=0;;attempt++){
    try{using(new WordTiming("snapshot.export"))return (string)doc.WordOpenXML;}
    catch(System.Runtime.InteropServices.COMException e)when(attempt<3){
     Connect.Log("snapshot.retry hr="+e.HResult.ToString("X8"));
     System.Threading.Thread.Sleep(40<<attempt);
    }
   }
  }
  internal static string Hash(dynamic doc)=>WordSnapshot.Digest((object)doc,FlatOpc((object)doc));
  // Proofing and pagination can split a text run at punctuation without
  // changing any characters or formatting. Only coalesce plain, identical
  // siblings. Fields, breaks, drawings, bookmarks and revisions are barriers.
  static void JoinProofingRuns(XDocument xml,XNamespace word){
   var run=word+"r";var props=word+"rPr";var text=word+"t";
   var space=XNamespace.Xml+"space";
   XElement PlainText(XElement r){
    if(r.Name!=run||r.HasAttributes||!(r.LastNode is XElement t)||t.Name!=text||t.HasElements||
       (t.HasAttributes&&t.Attributes().Any(a=>a.Name!=space)))return null;
    if(t.PreviousNode!=null&&(!(t.PreviousNode is XElement p)||p.Name!=props||p.PreviousNode!=null||
       p.Element(word+"rPrChange")!=null))return null;
    return t;
   }
   foreach(var paragraph in xml.Descendants(word+"p")){
    for(var r=paragraph.FirstNode as XElement;r!=null;r=r.NextNode as XElement){
     if(r.Name!=run||!(r.NextNode is XElement sibling)||sibling.Name!=run)continue;
     var t=PlainText(r);
     if(t==null)continue;
     StringBuilder joined=null;
     while(r.NextNode is XElement next&&PlainText(next) is XElement part&&XNode.DeepEquals(t.PreviousNode,part.PreviousNode)){
      if(joined==null)joined=new StringBuilder(t.Value);
      joined.Append(part.Value);next.Remove();
     }
     if(joined!=null){
      t.Value=joined.ToString();
      t.SetAttributeValue(space,joined.Length>0&&(char.IsWhiteSpace(joined[0])||char.IsWhiteSpace(joined[joined.Length-1]))?"preserve":null);
     }
    }
   }
  }
  internal static string Canonical(string raw){
   var xml=XDocument.Parse(raw);string w="http://schemas.openxmlformats.org/wordprocessingml/2006/main",w14="http://schemas.microsoft.com/office/word/2010/wordml";
   // Reading a chart range after reopening a document can materialize
   // Word's current view zoom. Other settings and layout remain significant.
   foreach(var zoom in xml.Descendants(XName.Get("settings",w)).Elements(XName.Get("zoom",w)).ToList())zoom.Remove();
   // Background pagination inserts lastRenderedPageBreak while the user is
   // idle. Explicit w:br, pageBreakBefore and section properties stay hashed.
   foreach(var e in xml.Descendants().Where(x=>x.Name.NamespaceName==w&&
    (x.Name.LocalName=="rsids"||x.Name.LocalName=="proofErr"||x.Name.LocalName=="proofState"||x.Name.LocalName=="lastRenderedPageBreak")).ToList())e.Remove();
   foreach(var attr in xml.Descendants().Attributes().Where(x=>(x.Name.NamespaceName==w&&x.Name.LocalName.StartsWith("rsid",StringComparison.Ordinal))||(x.Name.NamespaceName==w14&&(x.Name.LocalName=="paraId"||x.Name.LocalName=="textId"))).ToList())attr.Remove();
   // Word generates a fresh w14:anchorId on the VML fallback for an
   // unchanged line. Keep the drawing anchor, coordinates and all styling.
   foreach(var attr in xml.Descendants().Where(x=>x.Name.NamespaceName=="urn:schemas-microsoft-com:vml").Attributes(XName.Get("anchorId",w14)).ToList())attr.Remove();
   // Word regenerates this transient OLE export identifier on each snapshot.
   // Relationship targets and the embedded payload remain in the fingerprint.
   foreach(var attr in xml.Descendants().Where(x=>x.Name.NamespaceName=="urn:schemas-microsoft-com:office:office"&&x.Name.LocalName=="OLEObject").Attributes("ObjectID").ToList())attr.Remove();
   // Word exports new GUID suffixes for pie data points on every read.
   // Retain the point ordinal and all chart, workbook and formatting data.
   XNamespace chart="http://schemas.openxmlformats.org/drawingml/2006/chart";
   XNamespace c16="http://schemas.microsoft.com/office/drawing/2014/chart";
   foreach(var id in xml.Descendants(c16+"uniqueId").Where(e=>e.Ancestors(chart+"dPt").Any()).Attributes("val"))
    if(Guid.TryParseExact(id.Value,"B",out _))id.Value=id.Value.Substring(0,9)+"}";
   JoinProofingRuns(xml,w);
   using(new WordTiming("snapshot.xlsx"))NormalizeChartTimes(xml);
   return xml.ToString(System.Xml.Linq.SaveOptions.DisableFormatting);
  }
  internal static object Get(object obj,string path){foreach(string part in path.Split('.'))obj=obj.GetType().InvokeMember(part,BindingFlags.GetProperty,null,obj,null,CultureInfo.InvariantCulture);return obj;}
  internal static void Set(object obj,string path,object value){var parts=path.Split('.');for(int i=0;i<parts.Length-1;i++)obj=Get(obj,parts[i]);obj.GetType().InvokeMember(parts.Last(),BindingFlags.SetProperty,null,obj,new[]{value},CultureInfo.InvariantCulture);}
  static dynamic Range(dynamic doc,Dictionary<string,object>s){
   string area=S(s,"area","main");dynamic range;
   if(area=="main")range=doc.Content.Duplicate;
   else if(area=="header"||area=="footer"){
    int sec=I(s,"section",1),type=I(s,"type",1);CheckIndex(sec,(int)doc.Sections.Count);CheckIndex(type,3);
    dynamic h=area=="header"?doc.Sections[sec].Headers[type]:doc.Sections[sec].Footers[type];
    if(!(bool)h.Exists)throw new Exception("目标页眉/页脚不存在，请先在 section 设置首页/奇偶页选项并启用目标。");range=h.Range.Duplicate;
   }else if(area=="story"){
    int type=I(s,"type",1),chain=I(s,"chain",1);if(type<1||type>17||chain<1)throw new Exception("无效 story 范围");range=doc.StoryRanges[type].Duplicate;
    for(int i=1;i<chain;i++){range=range.NextStoryRange;if(range==null)throw new Exception("story chain 不存在");}
   }else if(area=="shape") {CheckIndex(I(s,"index"),(int)doc.Shapes.Count);range=doc.Shapes[I(s,"index")].TextFrame.TextRange.Duplicate;}
   else if(area=="page") {int n=I(s,"index",1);CheckIndex(n,(int)doc.ComputeStatistics(2));range=doc.GoTo(What:1,Which:1,Count:n);int start=(int)range.Start;int end=n<(int)doc.ComputeStatistics(2)?(int)doc.GoTo(What:1,Which:1,Count:n+1).Start:(int)doc.Content.End;range=doc.Range(start,end);}
   else throw new Exception("area 必须是 main/header/footer/story/shape/page");
   int first=(int)range.Start,last=(int)range.End,startPos=I(s,"start",first),endPos=I(s,"end",last);
   if(startPos<first||endPos<startPos||endPos>last)throw new Exception("范围超出目标文本区域");range.SetRange(startPos,endPos);return range;
  }
  static void CheckIndex(int n,int count){if(n<1||n>count)throw new Exception("索引超出范围 1.."+count);}
  internal static object Schema(int major,int compatibility=15){return new{minimumWord=14,drawing=WordFigures.DrawingSchema(major,compatibility),chart=WordFigures.ChartSchema(),propertySets=properties,scope=new{areas=new[]{"main","header","footer","story","shape","page"},coordinates="Word character offsets within selected story; section/type/chain/index are 1-based; header type: 1 primary, 2 first page, 3 even pages"},modern=new{commentThreads=major>=15,repeatingSectionControl=major>=15&&compatibility>=15,checkboxControl=major>=14&&compatibility>=14,controlColorAndAppearance=major>=15&&compatibility>=15},operations=new[]{"set","text","delete","update","unlink","linearize","build_up","equation_text","split_cell","merge_cell","tab_add","tab_clear","dropdown_add","dropdown_delete","dropdown_select","convert_inline","convert_float","replace_image","series_set","series_delete","chart_format","series_style","vector_style","align","distribute","group","ungroup","smartart_text","row_add","column_add","autofit","columns_set"},createKinds=new[]{"field","bookmark","control","footnote","endnote","toc","equation","textbox","shape","picture","table","chart","flowchart","vector","smartart","section_break","page_break","style"},limitations=new[]{"No arbitrary COM or existing OLE activation. New charts populate their own internal Excel sheet.","Object handles expire after any document change; inspect again.","Page ranges depend on current pagination; page setup belongs to sections.","Property support is probed on each object; missing interfaces are reported.","Ranges ending in table-cell markers cannot be replaced wholesale; select an inner range."}};}
  // Word exposes a number of IDispatch collections without a working
  // _NewEnum (notably Borders). Do not cast a COM proxy to IEnumerable.
  static IEnumerable<object> Indexed(dynamic collection){
   int total=(int)collection.Count;
   for(int i=1;i<=total;i++)yield return collection[i];
  }
  static IEnumerable<object> Items(dynamic doc,string kind,Dictionary<string,object>s){
   if(kind=="section"){foreach(dynamic x in Indexed(doc.Sections))yield return x;yield break;}
   if(kind=="style"){foreach(dynamic x in Indexed(doc.Styles))yield return x;yield break;}
   if(kind=="header"||kind=="footer"){CheckIndex(I(s,"section",1),(int)doc.Sections.Count);dynamic sec=doc.Sections[I(s,"section",1)];for(int t=1;t<=3;t++)yield return kind=="header"?sec.Headers[t]:sec.Footers[t];yield break;}
   dynamic r=Range(doc,s),collection=null;
   if(kind=="range"){yield return r;yield break;}
   if(kind=="row"||kind=="column"||kind=="border"){
    CheckIndex(I(s,"table",1),(int)r.Tables.Count);dynamic table=r.Tables[I(s,"table",1)];
    if(kind=="row")collection=table.Rows;else if(kind=="column")collection=table.Columns;else{dynamic target=table;if(s.ContainsKey("cell")){CheckIndex(I(s,"cell"),(int)table.Range.Cells.Count);target=table.Range.Cells[I(s,"cell")];}collection=target.Borders;}
    if(kind=="border"){
     for(int edge=-1;edge>=-8;edge--){
      object border;
      try{border=collection[edge];}catch(System.Runtime.InteropServices.COMException){continue;}
      yield return new KeyValuePair<int,object>(edge,border);
     }
    }else{
     int n=(int)collection.Count;
     for(int i=1;i<=n;i++){
      object item;
      try{item=collection[i];}
      catch(System.Runtime.InteropServices.COMException){throw new InvalidOperationException("合并表无法按行或列定位。请改用 kind=cell 和 scope.table，按 RowIndex、ColumnIndex 定位物理单元格。");}
      yield return item;
     }
    }
    yield break;
   }
   switch(kind){case "table":collection=r.Tables;break;case "cell":CheckIndex(I(s,"table",1),(int)r.Tables.Count);collection=r.Tables[I(s,"table",1)].Range.Cells;break;case "field":collection=r.Fields;break;case "bookmark":collection=r.Bookmarks;break;case "control":collection=r.ContentControls;break;case "footnote":collection=r.Footnotes;break;case "endnote":collection=r.Endnotes;break;case "toc":foreach(dynamic toc in Indexed(doc.TablesOfContents))if((bool)toc.Range.InRange(r))yield return toc;yield break;case "inline":collection=r.InlineShapes;break;case "shape":try{collection=r.ShapeRange;}catch{yield break;}break;case "equation":collection=r.OMaths;break;case "paragraph":collection=r.Paragraphs;break;case "smartart":
    foreach(dynamic shape in Indexed(r.InlineShapes)){
     bool has;try{has=(int)shape.HasSmartArt!=0;}catch{continue;}
     if(has)yield return shape.SmartArt;
    }
    object floating=null;try{floating=r.ShapeRange;}catch{}
    if(floating!=null)foreach(dynamic shape in Indexed(floating)){
     bool has;try{has=(int)shape.HasSmartArt!=0;}catch{continue;}
     if(has)yield return shape.SmartArt;
    }
    yield break;
   case "chart":case "ole":
    var page=new WordFigures.ChartPage();
    foreach(dynamic x in Indexed(r.InlineShapes)){
     if(kind=="chart"){
      bool has=false;try{has=(int)x.HasChart!=0;}catch{}
      if(has)yield return new Func<object>(()=>page.Resolve((object)doc,(object)x));
     }else if((int)x.Type==1||(int)x.Type==2)yield return x;
    }
    object shapes=null;try{shapes=r.ShapeRange;}catch{}if(shapes!=null)foreach(dynamic x in Indexed(shapes)){if(kind=="chart"){bool has=false;try{has=(int)x.HasChart!=0;}catch{}if(has)yield return x.Chart;}else if((int)x.Type==7||(int)x.Type==10)yield return x;}yield break;
    default:throw new Exception("不支持的对象类型");}
   foreach(dynamic x in Indexed(collection))yield return x;
  }
  static string ReferenceHash(dynamic doc){using(var sha=SHA256.Create())return Convert.ToBase64String(sha.ComputeHash(Encoding.UTF8.GetBytes((string)doc.Content.Text+"|"+(int)doc.InlineShapes.Count+"|"+(int)doc.Shapes.Count)));}
  internal static object ExportReference(dynamic doc,Dictionary<string,object>a){
   string handle=S(a,"handle");
   if(!tickets.TryGetValue(handle,out var ticket)||!new[]{"ole","inline","shape"}.Contains(ticket.Kind))throw new Exception("请先通过 pagepilot_objects 枚举 ole / inline / shape 并取得有效句柄。");
   // OLE storage timestamps can change between WordOpenXML exports without a
   // document edit. Bind this read-only snapshot to the live object and text/
   // object structure; always extract fresh bytes, never cache an old payload.
   if(!object.Equals(ticket.Doc,(object)doc)||ticket.ReferenceHash!=ReferenceHash(doc))throw new Exception("文档或对象已变化，请重新枚举对象。");
   dynamic value=ticket.Value;dynamic range;
   try{range=value.Range.Duplicate;}catch{range=value.Anchor.Duplicate;range.Expand(4);}
   // Read Flat OPC only. Never invoke OLEFormat.Object/Activate/DoVerb or follow links.
   string content=(string)range.WordOpenXML;
   if(content.Length>180*1024*1024)throw new Exception("对象包过大，请将嵌入文件另存后添加到工作区。");
   string folder=Path.Combine(Connect.Data,"references");Directory.CreateDirectory(folder);
   string file=Path.Combine(folder,"object-"+Guid.NewGuid().ToString("N")+".xml");
   File.WriteAllText(file,content,new UTF8Encoding(false));
   return new{packagePath=file,sourceDocument=(string)doc.FullName,handle,kind=ticket.Kind,readOnly=true,note="Snapshot of the selected object range; floating anchors may contain several objects. List parts before selecting one. External links are not fetched."};
  }
  internal static object Inspect(dynamic doc,Dictionary<string,object>a,Connect host){
   bool handles=!D(a,"scope").TryGetValue("include_handles",out var include)||(bool)include;
   if(S(a,"kind")=="chart_schema")return WordFigures.ChartProperties();
   string kind=S(a,"kind","range");if(kind=="schema")return Schema((int)double.Parse((string)doc.Application.Version,CultureInfo.InvariantCulture),(int)doc.CompatibilityMode);
   if(kind=="stories"){var stories=new List<object>();foreach(dynamic root in doc.StoryRanges){dynamic r=root;int chain=0;while(r!=null){stories.Add(new{area="story",type=(int)r.StoryType,chain=++chain,start=(int)r.Start,end=(int)r.End});r=r.NextStoryRange;}}return new{stories};}
   if(!properties.ContainsKey(kind))throw new Exception("未知对象类型");int start=I(a,"start",1),count=I(a,"count",50);if(start<1||count<1||count>200)throw new Exception("start>=1，count=1..200");
   // Assign tickets only after a successful enumeration. A partial COM
   // read must not evict usable handles or require two full OPC exports.
   var issued=new Dictionary<string,Ticket>();var rows=new List<object>();int index=0;bool more=false;
   IEnumerable<object> page;
   if(kind=="paragraph"){
    // Word can seek to a paragraph directly. Walking all skipped paragraphs
    // through COM makes deep pages needlessly expensive.
    dynamic paragraphs=Range(doc,D(a,"scope")).Paragraphs;
    int total=paragraphs.Count;
    index=start-1;
    page=Enumerable.Range(start,Math.Max(0,Math.Min(count+1,total-index))).Select(n=>(object)paragraphs[n]);
   }else page=Items(doc,kind,D(a,"scope"));
   using(new WordTiming("objects.properties"))
   foreach(object item in page){index++;if(index<start)continue;if(rows.Count>=count){more=true;break;}
    var edge=kind=="border"?(KeyValuePair<int,object>)item:default;
    dynamic obj=kind=="border"?edge.Value:item is Func<object> resolve?resolve():item;
    var values=new Dictionary<string,object>();var unavailable=new List<string>();
    bool absent=(kind=="header"||kind=="footer")&&!(bool)obj.Exists;
    foreach(string prop in properties[kind]){if(absent&&prop!="Exists"){unavailable.Add(prop);continue;}try{object v=Get(obj,prop);if(v==null||v is string||v is bool||v is IConvertible)values[prop]=v;}catch{unavailable.Add(prop);}}
    string[] extra=kind=="chart"?new[]{"Name","Type"}:
      kind=="paragraph"?new[]{"ID","Range.Start","Range.End","Range.StoryType","Range.Text"}:
      kind=="cell"?new[]{"Range.Start","Range.End","Range.StoryType","Range.Text","RowIndex","ColumnIndex","NestingLevel"}:
      kind=="border"||kind=="smartart"?Array.Empty<string>():kind=="row"||kind=="column"||kind=="table"?new[]{"Range.Start","Range.End","Range.StoryType","Range.Text","NestingLevel"}:
      new[]{"Name","ID","Type","Range.Start","Range.End","Range.StoryType","Range.Text","Code.Text","Result.Text","TextFrame.TextRange.Text","OLEFormat.ProgID","LinkFormat.SourceFullName","RowIndex","ColumnIndex","NestingLevel"};
    foreach(string prop in extra)try{if(absent)continue;object v=Get(obj,prop);if(v is string str&&str.Length>4000)v=str.Substring(0,4000);if(v is string||v is IConvertible)values[prop]=v;}catch{}
    if(kind=="range"){string content=(string)obj.Text??"";values["text"]=content.Length>16000?content.Substring(0,16000):content;values["textTruncated"]=content.Length>16000;values["start"]=(int)obj.Start;values["end"]=(int)obj.End;}
    if(kind=="chart"){
     using(new WordTiming("chart.inspect"))WordFigures.DescribeChart(obj,values,unavailable);
     if(D(a,"scope").TryGetValue("chart_properties",out var requested))
      values["chart_properties"]=WordFigures.ReadChartProperties((object)obj,(Dictionary<string,object>)requested,unavailable);
    }
    if(kind=="smartart")WordFigures.DescribeArt(obj,values);
    if(kind=="shape"&&D(a,"scope").ContainsKey("style_index")){
     try{WordFigures.DescribeStyle(obj,I(D(a,"scope"),"style_index"),values);}catch{unavailable.Add("appearance");}
    }
    if(kind=="shape"&&(int)obj.Type==20)WordFigures.DescribeDrawing(obj,values);
    if(kind=="border")values["edge"]=edge.Key;
    if(kind=="table"){
     try{values["rows"]=(int)obj.Rows.Count;values["columns"]=(int)obj.Columns.Count;
      values["physicalCells"]=(int)obj.Range.Cells.Count;values["uniform"]=(bool)obj.Uniform;
     }catch{unavailable.Add("grid");}
    }
    if(kind=="cell"){
     try{
      dynamic content=obj.Range.Duplicate;
      content.End=(int)content.End-1;
      values["innerStart"]=(int)content.Start;values["innerEnd"]=(int)content.End;
      values["hasNestedTables"]=(int)obj.Range.Tables.Count>1;
     }catch{unavailable.Add("innerRange");}
    }
    if(kind=="paragraph"){
     try{
      values["style"]=(string)obj.Style.NameLocal;
      values["inTable"]=(int)obj.Range.Tables.Count>0&&(bool)obj.Range.Information[12];
      values["borderTop"]=(int)obj.Borders[-1].LineStyle;
      values["borderBottom"]=(int)obj.Borders[-3].LineStyle;
     }catch{unavailable.Add("paragraphLayout");}
    }
    string id=handles?Guid.NewGuid().ToString("N"):null;
    if(handles)issued[id]=new Ticket{Doc=doc,Value=obj,Kind=kind};
    rows.Add(new{index,handle=id,properties=values,unavailableProperties=unavailable});
   }
   if(issued.Count>0){
    // ReferenceHash is used only for the read-only embedding export.
    // Fetching Content.Text can take seconds on large manuscripts.
    string referenceHash=null;
    if(kind=="inline"||kind=="shape"||kind=="ole")
     using(new WordTiming("objects.reference"))referenceHash=ReferenceHash(doc);
    var digest=host.Serving?WordSnapshot.Post((object)doc,FlatOpc((object)doc)):
     System.Threading.Tasks.Task.FromResult(Hash((object)doc));
    host.Observed(digest);
    if(tickets.Count+issued.Count>256)tickets.Clear();
    foreach(var pair in issued){pair.Value.Digest=digest;pair.Value.ReferenceHash=referenceHash;tickets[pair.Key]=pair.Value;}
   }
   return new{kind,objects=rows,nextStart=more?(int?)(start+rows.Count):null,requiresFreshInspectionAfterEdit=true};
  }
  static object ConvertValue(object original,object value){if(value==null)throw new Exception("属性不能为 null");if(original is string){if(!(value is string)||((string)value).Length>100000)throw new Exception("无效文本属性");return value;}if(original is bool){if(!(value is bool))throw new Exception("需要布尔值");return value;}double n=Convert.ToDouble(value,CultureInfo.InvariantCulture);if(double.IsNaN(n)||double.IsInfinity(n))throw new Exception("需要有限数值");return Convert.ChangeType(value,original.GetType(),CultureInfo.InvariantCulture);}
  internal static object Mutate(dynamic doc,string operation,Action action,string approvedHash=null,int count=0){
   // Authorize and back up the very same live, unsaved document snapshot.
   string raw=FlatOpc((object)doc),before=WordSnapshot.Digest((object)doc,raw);
   if(approvedHash!=null&&before!=approvedHash)return new{status="not_applied",code="CHANGED"};
   if((bool)doc.Application.UndoRecord.IsRecordingCustomRecord)return new{status="not_applied",code="UNDO_BUSY"};
   string backup;
   using(new WordTiming("mutation.backup"))backup=NativeTools.BackupSnapshot((object)doc,raw);
   bool recording=false,started=false;
   try{
    doc.Application.UndoRecord.StartCustomRecord("PagePilot "+operation);recording=started=true;
    using(new WordTiming("mutation.apply"))action();
    using(new WordTiming("mutation.endUndo"))doc.Application.UndoRecord.EndCustomRecord();recording=false;tickets.Clear();
    if(count>0)return new{status="completed",operation,backup,count,saved=(bool)doc.Saved};
    return new{status="completed",operation,backup};
   }catch(Exception ex){
    if(recording)try{doc.Application.UndoRecord.EndCustomRecord();recording=false;}catch{}
    bool rollback=false;
    try{
     if(Hash(doc)==before)rollback=true;
     else if(started&&!recording){doc.Undo(1);rollback=Hash(doc)==before;}
    }catch{}
    tickets.Clear();
    if(rollback&&ex is WordFigures.StyleException style)return new{status="not_applied",operation,backup,rollbackVerified=true,style=style.Key};
    return new{status=rollback?"not_applied":"recovery_required",operation,error=ex.GetBaseException().Message,backup,rollbackVerified=rollback};
   }
  }
  // Validation constructs an action but never calls it. Only these preflight
  // failures can be classified as not applied without a verified rollback.
  internal static object CheckedChange(Connect host,dynamic doc,Dictionary<string,object>a,bool edit,bool preview){
   string hash=preview&&a.TryGetValue("previewHash",out var hint)?hint as string:null;
   if(!preview){
    if(!a.TryGetValue("snapshot",out var data)||!(data is Dictionary<string,object> snapshot)||
       !host.MatchesApproval(snapshot)||!snapshot.TryGetValue("hash",out var digest)||!(digest is string))
     return new{status="not_applied",code="CHANGED"};
    hash=(string)digest;
   }
   try{
    return edit?Edit(doc,a,preview,hash):Create(doc,a,preview,hash);
   }catch(Exception ex)when(preview){
    if(ex is WordFigures.StyleException style)return new{status="not_applied",code="OBJECT_INVALID",style=style.Key};
    var message=ex.GetBaseException().Message;
    string code=message.Contains("句柄失效")?"STALE_HANDLE":message.Contains("只读或受保护")?"PROTECTED":"OBJECT_INVALID";
    return new{status="not_applied",code};
   }
  }
  internal static object Edit(dynamic doc,Dictionary<string,object>a,bool preview=false,string approvedHash=null){
   if((bool)doc.ReadOnly||(int)doc.ProtectionType!=-1)throw new Exception("文档只读或受保护，无法编辑。");
   string handle=S(a,"handle"),op=S(a,"operation","set");
   if(!tickets.TryGetValue(handle,out var ticket))throw new Exception("对象句柄失效：已过期，请重新枚举。");
   if(!object.Equals(ticket.Doc,(object)doc))throw new Exception("对象句柄失效：目标文档已切换。");
   // Mutate rechecks the approved hash immediately before every write.
   if(ticket.Hash!=(approvedHash??Hash((object)doc)))throw new Exception("对象句柄失效：文档内容或格式已变化，请重新枚举。");
   dynamic obj=ticket.Value;string kind=ticket.Kind;var p=D(a,"parameters");Action action;
   if(op=="set"){
    var patch=D(a,"properties");if(patch.Count==0)throw new Exception("缺少属性");var validated=new Dictionary<string,object>();int major=(int)double.Parse((string)doc.Application.Version,CultureInfo.InvariantCulture);
    foreach(var entry in patch){if(!properties[kind].Contains(entry.Key))throw new Exception("不允许修改属性 "+entry.Key);if(kind=="control"&&(major<15||(int)doc.CompatibilityMode<15)&&(entry.Key=="Color"||entry.Key=="Appearance"))throw new Exception("此属性需要 Word 2013+");if(kind=="style"&&(entry.Key=="BaseStyle"||entry.Key=="NextParagraphStyle")){string name=entry.Value as string;if(string.IsNullOrWhiteSpace(name))throw new Exception("需要已有样式名称");object existing=doc.Styles[name];validated[entry.Key]=name;}else validated[entry.Key]=ConvertValue(Get(obj,entry.Key),entry.Value);}
    action=()=>{foreach(var entry in validated)Set(obj,entry.Key,entry.Value);};
   }else if(op=="text"){
    if(!p.TryGetValue("text",out var textValue)||!(textValue is string text))throw new Exception("请明确提供 parameters.text。");
    dynamic r=kind=="range"?obj:kind=="shape"?obj.TextFrame.TextRange:obj.Range;
    if(!new[]{"range","shape","cell","control","footnote","endnote","bookmark","header","footer"}.Contains(kind))throw new Exception("此对象不支持文本替换");
    r=r.Duplicate;if(kind=="cell")r.End=(int)r.End-1;
    if((int)r.Start!=(int)r.End&&((int)r.Fields.Count>0||(int)r.InlineShapes.Count>0))
     throw new Exception("范围包含域或内嵌对象，请缩小到普通文本。");
    if(((string)r.Text??"").Contains('\a')||text.Contains('\a'))throw new Exception("不能整体覆盖含单元格边界的范围");action=()=>r.Text=text;
   }else if(op=="delete"){
    if(!new[]{"table","row","column","field","bookmark","control","footnote","endnote","toc","inline","shape","equation","style"}.Contains(kind))throw new Exception("此对象不支持删除");
    action=()=>{if(kind=="control")obj.Delete(false);else if(kind=="equation")obj.Range.Delete();else obj.Delete();};
   }else if(op=="update"&&(kind=="field"||kind=="toc"))action=()=>{if(kind=="field"&&!(bool)obj.Update())throw new Exception("域更新失败");if(kind=="toc")obj.Update();};
   else if(op=="unlink"&&kind=="field")action=()=>obj.Unlink();
   else if(op=="build_up"&&kind=="equation")action=()=>obj.BuildUp();
   else if(op=="linearize"&&kind=="equation")action=()=>obj.Linearize();
   else if(op=="equation_text"&&kind=="equation"){string text=S(p,"text");if(text.Length==0)throw new Exception("公式不能为空");dynamic r=obj.Range.Duplicate;int first=(int)r.Start;action=()=>{obj.Remove();r.Text=text;r.SetRange(first,first+text.Length);doc.OMaths.Add(r).OMaths[1].BuildUp();};}
   else if(op=="split_cell"&&kind=="cell"){int rows=I(p,"rows",1),cols=I(p,"columns",1);if(rows<1||cols<1||rows*cols>1000)throw new Exception("拆分尺寸无效");action=()=>obj.Split(rows,cols);}
   else if(op=="merge_cell"&&kind=="cell"){if(!tickets.TryGetValue(S(p,"other_handle"),out var other)||other.Kind!="cell"||other.Hash!=ticket.Hash||!object.Equals(other.Doc,ticket.Doc))throw new Exception("第二单元格句柄失效");dynamic b=other.Value;if(!object.Equals(obj.Range.Tables[1],b.Range.Tables[1]))throw new Exception("只能合并同一表格的单元格");action=()=>obj.Merge(b);}
   else if((op=="tab_add"||op=="tab_clear")&&(kind=="paragraph"||kind=="range")){dynamic tabs=kind=="paragraph"?obj.Format.TabStops:obj.ParagraphFormat.TabStops;float pos=Convert.ToSingle(p.ContainsKey("position")?p["position"]:0);if(float.IsNaN(pos)||float.IsInfinity(pos)||pos<0||pos>1584)throw new Exception("制表位位置无效");int align=I(p,"alignment"),leader=I(p,"leader");if(align<0||align>4||leader<0||leader>5)throw new Exception("制表位属性无效");action=()=>{if(op=="tab_clear")tabs.ClearAll();else tabs.Add(pos,align,leader);};}
   else if(op.StartsWith("dropdown_")&&kind=="control"){
    if((int)obj.Type!=3&&(int)obj.Type!=4)throw new Exception("需要组合框或下拉列表控件");int i=I(p,"index",1);if(op!="dropdown_add")CheckIndex(i,(int)obj.DropdownListEntries.Count);
    if(op=="dropdown_add"){string text=S(p,"text"),value=S(p,"value",text);if(text.Length==0)throw new Exception("列表文字不能为空");action=()=>obj.DropdownListEntries.Add(text,value);}
    else if(op=="dropdown_delete")action=()=>obj.DropdownListEntries[i].Delete();else if(op=="dropdown_select")action=()=>obj.DropdownListEntries[i].Select();else throw new Exception("未知列表操作");
   }else if(op=="convert_inline"&&kind=="shape")action=()=>obj.ConvertToInlineShape();
   else if(op=="convert_float"&&kind=="inline")action=()=>obj.ConvertToShape();
   else if(op=="replace_image"&&kind=="inline"){
    if((int)obj.Type!=3&&(int)obj.Type!=4)throw new Exception("需要图片对象");string path=System.IO.Path.GetFullPath(S(p,"path"));if(!System.IO.File.Exists(path))throw new Exception("图片不存在");float width=(float)obj.Width,height=(float)obj.Height;string alt=(string)obj.AlternativeText;dynamic r=obj.Range.Duplicate;action=()=>{obj.Delete();r.Collapse(1);dynamic image=r.InlineShapes.AddPicture(path,false,true,r);image.LockAspectRatio=0;image.Width=width;image.Height=height;image.AlternativeText=alt;};

   }else if(op=="replace_image"&&kind=="shape"){
    if((int)obj.Type!=11&&(int)obj.Type!=13)throw new Exception("需要浮动图片对象");string path=System.IO.Path.GetFullPath(S(p,"path"));if(!System.IO.File.Exists(path))throw new Exception("图片不存在");dynamic anchor=obj.Anchor.Duplicate;var preserve=new Dictionary<string,object>();foreach(string key in new[]{"Left","Top","Width","Height","Rotation","AlternativeText","Title","WrapFormat.Type","RelativeHorizontalPosition","RelativeVerticalPosition","LockAnchor","LayoutInCell"})preserve[key]=Get(obj,key);action=()=>{obj.Delete();dynamic image=doc.Shapes.AddPicture(path,false,true,0,0,Convert.ToSingle(preserve["Width"]),Convert.ToSingle(preserve["Height"]),anchor);foreach(var value in preserve)Set(image,value.Key,value.Value);};
   }else if(kind=="chart"&&(op=="series_set"||op=="series_style"||op=="chart_format")){
    action=WordFigures.EditChart(doc,obj,op,p);
   }else if(kind=="shape"&&new[]{"vector_style","align","distribute","group","ungroup"}.Contains(op)){
    object[] targets=null;
    if(p.ContainsKey("handles")){
     if(p.ContainsKey("indices")||op=="vector_style"||op=="ungroup")throw new ArgumentException();
     var group=new List<object>{(object)obj};
     foreach(string key in (ArrayList)p["handles"]){
      if(!tickets.TryGetValue(key,out var other)||other.Kind!="shape"||other.Hash!=ticket.Hash||!object.Equals(other.Doc,ticket.Doc))
       throw new Exception("形状句柄失效，请重新枚举。");
      group.Add(other.Value);
     }
     targets=group.ToArray();
    }
    action=WordFigures.Arrange(doc,obj,op,p,targets);
   }else if(op=="smartart_text"&&kind=="smartart"){
    action=WordFigures.EditNode(obj,p);
   }else if(op=="series_delete"&&kind=="chart"){int i=I(p,"index");CheckIndex(i,(int)obj.SeriesCollection().Count);action=()=>obj.SeriesCollection(i).Delete();}
   else if((op=="row_add"||op=="column_add")&&kind=="table"){dynamic list=op=="row_add"?obj.Rows:obj.Columns;int before=I(p,"before",(int)list.Count+1);CheckIndex(before,(int)list.Count+1);action=()=>{if(before>(int)list.Count)list.Add();else list.Add(list[before]);};}
   else if(op=="autofit"&&kind=="table"){int behavior=I(p,"behavior",0);if(behavior<0||behavior>2)throw new Exception("behavior: 0 fixed, 1 content, 2 window");action=()=>obj.AutoFitBehavior(behavior);}
   else if(op=="columns_set"&&kind=="section"){int count=I(p,"count",1);if(count<1||count>12)throw new Exception("栏数必须为 1..12");action=()=>obj.PageSetup.TextColumns.SetCount(count);}
   else throw new Exception("此类型不支持操作 "+op);
   if(preview)return new{status="ready"};
   return Mutate(doc,op,action,approvedHash??ticket.Hash);
  }
  internal static object Create(dynamic doc,Dictionary<string,object>a,bool preview=false,string approvedHash=null){
   if((bool)doc.ReadOnly||(int)doc.ProtectionType!=-1)throw new Exception("文档只读或受保护，无法编辑。");
   string kind=S(a,"kind");var p=D(a,"parameters");dynamic range=Range(doc,D(a,"scope"));Action action;string text=S(p,"text");
   var scope=D(a,"scope");
   if((int)range.Start!=(int)range.End&&(!scope.ContainsKey("start")||!scope.ContainsKey("end"))&&
      new[]{"field","picture","table","control","equation","toc"}.Contains(kind))
    throw new Exception("请明确给出 start 和 end，插入对象时二者应相等。");
   switch(kind){
    case "field":if(string.IsNullOrWhiteSpace(text))throw new Exception("缺少域代码");action=()=>range.Fields.Add(range,-1,text,true);break;
    case "bookmark":string name=S(p,"name");if(!System.Text.RegularExpressions.Regex.IsMatch(name,@"^[A-Za-z_][A-Za-z0-9_]{0,39}$")||(bool)doc.Bookmarks.Exists(name))throw new Exception("书签名无效或已存在");action=()=>doc.Bookmarks.Add(name,range);break;
    case "control":int type=I(p,"type",0),major=(int)double.Parse((string)doc.Application.Version,CultureInfo.InvariantCulture);if(type<0||type>9||(type==8&&(int)doc.CompatibilityMode<14)||(type==9&&(major<15||(int)doc.CompatibilityMode<15)))throw new Exception("控件类型不受此 Word 版本支持");action=()=>{dynamic c=doc.ContentControls.Add(type,range);c.Title=S(p,"title","PagePilot");c.Tag=S(p,"tag");if(text.Length>0&&(type==0||type==1))c.Range.Text=text;};break;
    case "footnote":action=()=>doc.Footnotes.Add(range,Text:text);break;
    case "endnote":action=()=>doc.Endnotes.Add(range,Text:text);break;
    case "toc":int upper=I(p,"upper",1),lower=I(p,"lower",9);if(upper<1||lower<upper||lower>9)throw new Exception("目录级别必须在 1..9");action=()=>doc.TablesOfContents.Add(range,UseHeadingStyles:true,UpperHeadingLevel:upper,LowerHeadingLevel:lower,UseOutlineLevels:true);break;
    case "equation":if(text.Length==0)throw new Exception("公式不能为空");action=()=>{int first=(int)range.Start;range.Text=text;range.SetRange(first,first+text.Length);dynamic math=doc.OMaths.Add(range);math.OMaths[1].BuildUp();};break;
    case "textbox":case "shape":int shape=I(p,"type",1);if(shape<1||shape>183)throw new Exception("形状类型超出范围");float width=Number(p,"width",144,1,1584),height=Number(p,"height",72,1,1584),left=Number(p,"left",0,-1584,1584),top=Number(p,"top",0,-1584,1584);action=()=>{dynamic o=kind=="textbox"?doc.Shapes.AddTextbox(1,left,top,width,height,range):doc.Shapes.AddShape(shape,left,top,width,height,range);if(text.Length>0)o.TextFrame.TextRange.Text=text;};break;
    case "flowchart":case "chart":case "vector":case "smartart":
     if(!scope.ContainsKey("start")||!scope.ContainsKey("end")||(int)range.Start!=(int)range.End||(int)range.StoryType!=1)
      throw new Exception("图形需要正文中明确的插入点。");
     action=WordFigures.Prepare(doc,range,kind,p);break;
    case "picture":string path=System.IO.Path.GetFullPath(S(p,"path"));if(!System.IO.File.Exists(path))throw new Exception("图片不存在");action=()=>range.InlineShapes.AddPicture(path,false,true,range);break;
    case "table":int rows=I(p,"rows",2),cols=I(p,"columns",2);if(rows<1||cols<1||cols>63||rows*cols>10000)throw new Exception("表格尺寸无效");action=()=>doc.Tables.Add(range,rows,cols);break;
    case "section_break":int breakType=I(p,"type",2);if(!new[]{2,3,4,5}.Contains(breakType))throw new Exception("分节符 type: 2 next page, 3 continuous, 4 even, 5 odd");if((int)range.Start!=(int)range.End)throw new Exception("分节符需要折叠范围");action=()=>range.InsertBreak(breakType);break;
    case "page_break":if((int)range.Start!=(int)range.End)throw new Exception("分页符需要折叠范围");action=()=>range.InsertBreak(7);break;
    case "style":string styleName=S(p,"name");int styleType=I(p,"type",1);if(styleName.Length<1||styleName.Length>253||styleType<1||styleType>4)throw new Exception("样式参数无效");foreach(dynamic st in Indexed(doc.Styles))if((string)st.NameLocal==styleName)throw new Exception("样式已存在");action=()=>doc.Styles.Add(styleName,styleType);break;
    default:throw new Exception("不支持创建类型 "+kind);
   }
   if(preview)return new{status="ready"};
   return Mutate(doc,"create_"+kind,action,approvedHash);
  }
  static float Number(Dictionary<string,object>p,string key,float fallback,float min,float max){float v=p.ContainsKey(key)?Convert.ToSingle(p[key]):fallback;if(float.IsNaN(v)||float.IsInfinity(v)||v<min||v>max)throw new Exception("无效参数 "+key);return v;}
 }
}
