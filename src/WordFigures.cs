using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
using Args=System.Collections.Generic.Dictionary<string,object>;
namespace PagePilot {
 internal static partial class WordFigures {
  static void Require(bool value,[System.Runtime.CompilerServices.CallerMemberName]string member="",[System.Runtime.CompilerServices.CallerLineNumber]int line=0){
   if(!value)throw new ArgumentException("请检查图形参数、插入点和 Word 兼容性。("+member+" "+line+")");
  }
  static string Text(object x,int limit=80){
   string s=x as string;
   Require(!string.IsNullOrWhiteSpace(s)&&s.Length<=limit&&!s.Any(char.IsControl));
   return s;
  }
  static string Label(object x){
   string s=Text(x);
   Require(!"=+-@".Contains(s.TrimStart()[0]));
   return s;
  }
  static void PopulateWorkbook(dynamic chart,string[] names,object[] labels,double[][] values,bool scatter){
   dynamic book;
   try{using(new WordTiming("chart.book"))book=chart.ChartData.Workbook;}
   catch(System.Runtime.InteropServices.COMException){
    using(new WordTiming("chart.activate")){chart.ChartData.Activate();book=chart.ChartData.Workbook;}
   }
   using(var sheet=new ChartBook((object)book)){
    using var sheetTimer=new WordTiming("chart.data");
    sheet.Clear();
    int end=labels.Length+1;
    string col=((char)('A'+names.Length)).ToString();
    var cells=new object[end,names.Length+1];
    for(int j=0;j<names.Length;j++)cells[0,j+1]=names[j];
    for(int i=0;i<labels.Length;i++){
     cells[i+1,0]=labels[i];
     for(int j=0;j<names.Length;j++)cells[i+1,j+1]=values[j][i];
    }
    if(!scatter)sheet.Range("A1","A"+end).NumberFormat="@";
    sheet.Range("A1",col+"1").NumberFormat="@";
    sheet.Range("A1",col+end).Value2=cells;
    chart.SetSourceData(sheet.Source(col,end),2);
    sheet.Save=true;
   }
  }
  internal static Action Prepare(dynamic doc,dynamic range,string kind,Args p){
   Require((int)range.Tables.Count==0&&range.ParentContentControl==null);
   if((int)doc.CompatibilityMode<12)throw new NotSupportedException("请使用支持原生图形的 Open XML 文档。");
   if(kind=="smartart")return SmartArt(doc,range,p);
   if(kind=="flowchart"||kind=="vector")return Drawing(doc,range,kind,p);
   string kindName=p.ContainsKey("type")?(string)p["type"]:"column";
   int type=ChartTypes[kindName];
   bool scatter=type==-4169,combo=kindName=="combo";
   string title=p.ContainsKey("title")?Text(p["title"],160):"";
   var labels=Categories(p,scatter);
   var series=((ArrayList)p["series"]).Cast<Args>().ToArray();
   Require(labels.Length>=1&&labels.Length<=MaxPoints&&series.Length>0&&series.Length<=(type==5?1:MaxSeries));
   Require(!combo||series.Length>=2);
   string[] names=series.Select(s=>Label(s["name"])).ToArray();
   var values=series.Select(Numbers).ToArray();
   Require(values.All(v=>v.Length==labels.Length));
   var format=ChartFormat(p,type,series.Length,combo,true);
   int major=(int)double.Parse((string)doc.Application.Version,CultureInfo.InvariantCulture);
   return ()=>{
    // Only the new internal chart has a workbook we own. Never activate an
    // existing embedding, follow a link or use Excel.ActiveWorkbook.
    var package=major>=15&&(int)doc.CompatibilityMode>=14&&!(bool)doc.TrackRevisions
     ?ChartPackage.Build(kindName,names,labels,values):null;
    dynamic inline;
    if(package!=null)inline=package.Insert((object)doc,(object)range);
    else using(new WordTiming("chart.add"))inline=major>=15?doc.InlineShapes.AddChart2(-1,type,range,true):doc.InlineShapes.AddChart(type,range);
    dynamic chart=inline.Chart;
    if((bool)chart.ChartData.IsLinked)throw new InvalidOperationException("拒绝外链图表。");
    if(package==null)PopulateWorkbook((object)chart,names,labels,values,scatter);
    using var verifyTimer=new WordTiming("chart.formatAndVerify");
    chart.HasLegend=names.Length>1||type==5||type==-4120;
    chart.HasTitle=title.Length>0;if(title.Length>0)chart.ChartTitle.Text=title;
    if(combo){
     dynamic line=chart.SeriesCollection(series.Length);
     line.ChartType=4;line.AxisGroup=2;
     Require((int)line.ChartType==4&&(int)line.AxisGroup==2);
    }
    format(chart);
    Require((int)chart.SeriesCollection().Count==series.Length);
    for(int j=0;j<series.Length;j++){
     VerifySeries(chart.SeriesCollection(j+1),names[j],values[j],labels);
    }
    RememberChart((object)doc,(object)inline,(object)chart,package);
   };
  }
 }
}
