using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Xml.Linq;
namespace PagePilot {
 internal static partial class WordFigures {
  // Generate only fixed, local relationships. No file, XML or formula is
  // accepted from a caller. Rust produces both data caches from one input.
  sealed class ChartPackage {
   const string Rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
   const string ChartNs="http://schemas.openxmlformats.org/drawingml/2006/chart";
   const string Office="application/vnd.openxmlformats-officedocument.";
   const string Relationships="application/vnd.openxmlformats-package.relationships+xml";
   static readonly Encoding Utf8=new UTF8Encoding(false,true);
   string Kind;
   string[] Names;
   object[] Labels;
   double[][] Values;
   string chart;
   byte[] book;

   static async Task Send(Stream input,byte[] request){
    using(input)await input.WriteAsync(request,0,request.Length).ConfigureAwait(false);
   }
   public static ChartPackage Build(string kind,string[] names,object[] labels,double[][] values){
    var exe=Path.Combine(Connect.Root,"native","pagepilot-core.exe");
    if(Environment.GetEnvironmentVariable("PAGEPILOT_DISABLE_RUST")=="1"||!File.Exists(exe))return null;
    using var timer=new WordTiming("chart.rust");
    try{
     var json=new JavaScriptSerializer{MaxJsonLength=16*1024*1024};
     var input=Utf8.GetBytes(json.Serialize(new{kind,names,categories=labels,values}));
     var start=new ProcessStartInfo(exe,"--chart-parts"){
      UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,
      RedirectStandardOutput=true,StandardOutputEncoding=Utf8
     };
     using var child=Process.Start(start);
     var read=child.StandardOutput.ReadToEndAsync();
     var send=Send(child.StandardInput.BaseStream,input);
     try{
      if(!Task.WhenAll(send,read).Wait(3000)||!child.WaitForExit(500)||child.ExitCode!=0)return null;
     }finally{if(!child.HasExited)child.Kill();}
     var parts=json.Deserialize<System.Collections.Generic.Dictionary<string,string>>(read.Result);
     return new ChartPackage{Kind=kind,Names=names,Labels=labels,Values=values,
      chart=parts["chart"],book=Workbook(parts["worksheet"])};
    }catch(Exception e){
     Connect.Log("chart.native.unavailable "+e.GetType().Name);return null;
    }
   }
   static string Link(string kind,string target)=>
    $"<Relationships xmlns='http://schemas.openxmlformats.org/package/2006/relationships'><Relationship Id='rId1' Type='{Rel}/{kind}' Target='{target}'/></Relationships>";
   static byte[] Workbook(string worksheet){
    using var file=new MemoryStream();
    using(var zip=new ZipArchive(file,ZipArchiveMode.Create,true)){
     void Put(string path,string xml){
      var entry=zip.CreateEntry(path,CompressionLevel.Fastest);
      entry.LastWriteTime=new DateTimeOffset(2000,1,1,0,0,0,TimeSpan.Zero);
      using var stream=entry.Open();
      var bytes=Utf8.GetBytes(xml);
      stream.Write(bytes,0,bytes.Length);
     }
     Put("[Content_Types].xml","<Types xmlns='http://schemas.openxmlformats.org/package/2006/content-types'>"+
      $"<Default Extension='rels' ContentType='{Relationships}'/><Default Extension='xml' ContentType='application/xml'/>"+
      $"<Override PartName='/xl/workbook.xml' ContentType='{Office}spreadsheetml.sheet.main+xml'/>"+
      $"<Override PartName='/xl/worksheets/sheet1.xml' ContentType='{Office}spreadsheetml.worksheet+xml'/></Types>");
     Put("_rels/.rels",Link("officeDocument","xl/workbook.xml"));
     Put("xl/workbook.xml",$"<workbook xmlns='http://schemas.openxmlformats.org/spreadsheetml/2006/main' xmlns:r='{Rel}'><sheets><sheet name='Data' sheetId='1' r:id='rId1'/></sheets></workbook>");
     Put("xl/_rels/workbook.xml.rels",Link("worksheet","worksheets/sheet1.xml"));
     Put("xl/worksheets/sheet1.xml",worksheet);
    }
    return file.ToArray();
   }
   string Package(string geometry){
    string Part(string path,string type,string xml)=>
     $"<pkg:part pkg:name='/{path}' pkg:contentType='{type}'><pkg:xmlData>{xml}</pkg:xmlData></pkg:part>";
    string Links(string path,string kind,string target)=>Part(path,Relationships,Link(kind,target));
    var drawing=$"<w:document xmlns:w='http://schemas.openxmlformats.org/wordprocessingml/2006/main' xmlns:r='{Rel}' "+
     $"xmlns:wp='http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing' xmlns:c='{ChartNs}' xmlns:a='http://schemas.openxmlformats.org/drawingml/2006/main'>"+
     $"<w:body><w:p><w:r><w:drawing><wp:inline>{geometry}<a:graphic><a:graphicData uri='{ChartNs}'><c:chart r:id='rId1'/>"+
     "</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:body></w:document>";
    return "<pkg:package xmlns:pkg='http://schemas.microsoft.com/office/2006/xmlPackage'>"+
     Links("_rels/.rels","officeDocument","word/document.xml")+
     Part("word/document.xml",Office+"wordprocessingml.document.main+xml",drawing)+
     Links("word/_rels/document.xml.rels","chart","charts/chart1.xml")+
     Part("word/charts/chart1.xml",Office+"drawingml.chart+xml",chart)+
     Links("word/charts/_rels/chart1.xml.rels","package","../embeddings/Data.xlsx")+
     $"<pkg:part pkg:name='/word/embeddings/Data.xlsx' pkg:contentType='{Office}spreadsheetml.sheet' pkg:compression='store'>"+
     $"<pkg:binaryData>{Convert.ToBase64String(book)}</pkg:binaryData></pkg:part></pkg:package>";
   }
   // Recognize a reopened package by reproducing its entire data workbook.
   // No Excel activation, external link traversal, or trust in a file name.
   public static ChartPackage Recognize(OwnedChart item,int type,int count){
    try{
     dynamic chartObject=item.Chart;
     dynamic range=((dynamic)item.Inline).Range;
     if((int)range.StoryType!=1||(int)range.Tables.Count!=0)return null;
     dynamic paragraph=range.Paragraphs[1].Range;
     if((int)paragraph.InlineShapes.Count!=1)return null;
     XNamespace pkg="http://schemas.microsoft.com/office/2006/xmlPackage";
     var xml=XDocument.Parse((string)paragraph.WordOpenXML);
     var bin=xml.Descendants(pkg+"binaryData").SingleOrDefault();
     if(bin==null)return null;
     string kind=ChartTypes.FirstOrDefault(k=>k.Value==type).Key;
     if(count>1&&(int)chartObject.SeriesCollection(count).AxisGroup==2)kind="combo";
     if(kind==null)return null;
     var names=new string[count];var values=new double[count][];
     object[] labels=null;
     for(int i=0;i<count;i++){
      dynamic s=chartObject.SeriesCollection(i+1);
      names[i]=Label((object)s.Name);
      if(i==0)labels=Points((object)s.XValues).Select(v=>type==-4169?(object)ChartNumber(v):Label(v)).ToArray();
      if(labels.Length>MaxPoints||!SameLabels((object)s.XValues,labels))return null;
      values[i]=Points((object)s.Values).Select(ChartNumber).ToArray();
      if(values[i].Length!=labels.Length)return null;
     }
     var candidate=Build(kind,names,labels,values);
     return candidate!=null&&Convert.FromBase64String(bin.Value).SequenceEqual(candidate.book)?candidate:null;
    }catch(Exception e){
     Connect.Log("chart.recognize.unavailable "+e.GetType().Name);
     return null;
    }
   }
   // Rebuild just the data references of a live chart we made. Preserve the
   // Word-authored style, axes, individual points, labels and secondary plots.
   // A changed workbook, foreign formula or extra relationship is ineligible.
   public bool CanAppend=>Kind!="pie"&&Kind!="combo"&&Names.Length<MaxSeries;
   public bool Update(object document,OwnedChart owner,int count,IReadOnlyList<SeriesChange> changes,object[] labels){
    bool Ineligible(string reason){Connect.Log("chart.update.unsupported "+reason);return false;}
    dynamic doc=document,shape=owner.Inline;
    if((bool)doc.TrackRevisions||count!=Names.Length||labels.Length!=Labels.Length&&changes.Count!=count)return false;
    dynamic range=shape.Range;
    if((int)range.StoryType!=1||(int)range.End-(int)range.Start!=1||(int)range.Tables.Count!=0||
       range.ParentContentControl!=null||(int)range.Bookmarks.Count!=0||(int)range.Comments.Count!=0)return false;
    using var timer=new WordTiming("chart.update");
    XNamespace pkg="http://schemas.microsoft.com/office/2006/xmlPackage",c=ChartNs,r=Rel;
    XNamespace wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
    // Word sometimes exports an empty one-character range at a paragraph
    // boundary. A single-chart paragraph has an unambiguous drawing too.
    int start=range.Start;
    range=doc.Range(start,start+1);
    if((int)range.InlineShapes.Count!=1||(int)range.InlineShapes[1].HasChart==0)return Ineligible("anchor");
    dynamic paragraph=range.Paragraphs[1].Range;
    dynamic export=(int)paragraph.InlineShapes.Count==1?paragraph:range;
    var source=XDocument.Parse((string)export.WordOpenXML,LoadOptions.PreserveWhitespace);
    var books=source.Descendants(pkg+"binaryData").ToList();
    var roots=source.Descendants(c+"chartSpace").ToList();
    var drawings=source.Descendants(wp+"inline").ToList();
    if(books.Count!=1||roots.Count!=1||drawings.Count!=1)return Ineligible($"parts={books.Count},{roots.Count},{drawings.Count}");
    // A workbook edited outside this pipeline is no longer ours to replace.
    // Never fall back to activating it after an identity mismatch.
    Require(Convert.FromBase64String(books[0].Value).SequenceEqual(book));
    var root=roots[0];
    var rels=root.DescendantsAndSelf().Attributes().Where(a=>a.Name.Namespace==r).ToList();
    if(rels.Count!=1||rels[0].Parent!=root.Element(c+"externalData")||rels[0].Name!=r+"id")return Ineligible("relationships");
    var extent=drawings[0].Element(wp+"extent");
    var meta=drawings[0].Element(wp+"docPr");
    if(extent==null||meta==null||meta.HasElements||extent.HasElements)return Ineligible("geometry");
    var geometry=extent.ToString(SaveOptions.DisableFormatting)+meta.ToString(SaveOptions.DisableFormatting);
    var series=root.Descendants(c+"ser").ToList();
    if(series.Count!=count||series.Where((s,i)=>(int?)s.Element(c+"idx")?.Attribute("val")!=i).Any())return Ineligible("series");
    if(labels.Length<Labels.Length&&series.SelectMany(s=>s.Descendants(c+"dPt").Concat(s.Descendants(c+"dLbl")))
       .Any(p=>(int?)p.Element(c+"idx")?.Attribute("val")>=labels.Length))return Ineligible("point formatting");
    var expected=XElement.Parse(chart);
    Require(root.Descendants(c+"f").Select(x=>x.Value).SequenceEqual(expected.Descendants(c+"f").Select(x=>x.Value)));
    var names=(string[])Names.Clone();
    var values=(double[][])Values.Clone();
    bool append=changes.Count==1&&changes[0].Index==count+1;
    if(append){
     if(!CanAppend||!SameLabels(Labels,labels))return false;
     Array.Resize(ref names,count+1);
     Array.Resize(ref values,count+1);
    }
    foreach(var edit in changes){
     names[edit.Index-1]=edit.Name;
     values[edit.Index-1]=edit.Data;
    }
    var next=Build(Kind,names,count==changes.Count?labels:Labels,values);
    if(next==null)return false;
    var replacements=XElement.Parse(next.chart).Descendants(c+"ser").ToArray();
    foreach(var edit in changes){
     var replacement=replacements[edit.Index-1];
     if(append){
      series[count-1].AddAfterSelf(replacement);
      continue;
     }
     var target=series[edit.Index-1];
     foreach(string tag in new[]{"tx","cat","val","xVal","yVal"}){
      var part=replacement.Element(c+tag);
      if(part==null)continue;
      if(target.Element(c+tag)==null)return false;
      target.Element(c+tag).ReplaceWith(part);
     }
    }
    rels[0].Value="rId1";
    next.chart=root.ToString(SaveOptions.DisableFormatting);
    var inline=next.Insert(document,(object)range,geometry);
    owner.Inline=inline;
    owner.Chart=((dynamic)inline).Chart;
    owner.Package=next;
    return true;
   }
   public object Insert(dynamic doc,dynamic range,string geometry=null){
    int pos=range.Start,end=range.End,length=doc.Content.End;
    if(geometry==null){
     dynamic page=range.PageSetup;
     double available=page.PageWidth-page.LeftMargin-page.RightMargin;
     var width=(int)(Math.Min(432,Math.Max(72,available))*12700);
     geometry=$"<wp:extent cx='{width}' cy='{width*7/12}'/><wp:docPr id='1' name='Chart'/>";
    }
    var xml=Package(geometry);
    // Inserting an entire package into a paragraph changes its style and
    // adds a paragraph mark. Copy only the one inline object, no clipboard.
    using var timer=new WordTiming("chart.insert");
    dynamic scratch=doc.Application.Documents.Add(Visible:false);
    try{
     scratch.Range(0,0).InsertXML(xml);
     Require((int)scratch.InlineShapes.Count==1&&(int)scratch.InlineShapes[1].HasChart!=0);
     range.FormattedText=scratch.InlineShapes[1].Range.FormattedText;
    }finally{scratch.Close(0);}
    Require((int)doc.Content.End==length+1-(end-pos));
    dynamic inline=doc.Range(pos,pos+1).InlineShapes[1];
    Require((int)inline.HasChart!=0);
    return inline;
   }
  }
 }
}
