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
  internal static Action Prepare(dynamic doc,dynamic range,string kind,Args p){
   Require((int)range.Tables.Count==0&&range.ParentContentControl==null);
   if((int)doc.CompatibilityMode<12)throw new NotSupportedException("请使用支持原生图形的 Open XML 文档。");
   if(kind=="smartart")return SmartArt(doc,range,p);
   if(kind=="flowchart"||kind=="vector")return Drawing(doc,range,kind,p);
   var types=new Dictionary<string,int>{{"column",51},{"line",4},{"pie",5},{"bar",57}};
   int type=types[p.ContainsKey("type")?(string)p["type"]:"column"];
   string title=p.ContainsKey("title")?Text(p["title"],160):"";
   var labels=((ArrayList)p["categories"]).Cast<object>().Select(Label).ToArray();
   var series=((ArrayList)p["series"]).Cast<Args>().ToArray();
   Require(labels.Length>=1&&labels.Length<=256&&series.Length>0&&series.Length<=(type==5?1:8));
   string[] names=series.Select(s=>Label(s["name"])).ToArray();
   var values=series.Select(s=>((ArrayList)s["values"]).Cast<object>().Select(x=>{
    Require(x is int||x is long||x is double||x is decimal);
    double n=Convert.ToDouble(x,CultureInfo.InvariantCulture);Require(Math.Abs(n)<=1e100);return n;
   }).ToArray()).ToArray();
   Require(values.All(v=>v.Length==labels.Length));
   int major=(int)double.Parse((string)doc.Application.Version,CultureInfo.InvariantCulture);
   return ()=>{
    // Only the new internal chart has a workbook we own. Never activate an
    // existing embedding, follow a link or use Excel.ActiveWorkbook.
    dynamic inline=major>=15?doc.InlineShapes.AddChart2(-1,type,range,true):doc.InlineShapes.AddChart(type,range);
    dynamic chart=inline.Chart;
    if((bool)chart.ChartData.IsLinked)throw new InvalidOperationException("拒绝外链图表。");
    dynamic book;
    try{book=chart.ChartData.Workbook;}
    catch(System.Runtime.InteropServices.COMException){
     chart.ChartData.Activate();book=chart.ChartData.Workbook;
    }
    bool ready=false;
    try{
     dynamic sheet=book.Worksheets[1];
     sheet.UsedRange.ClearContents();
     int end=labels.Length+1;
     string col=((char)('A'+series.Length)).ToString();
     var cells=new object[end,series.Length+1];
     for(int j=0;j<names.Length;j++)cells[0,j+1]=names[j];
     for(int i=0;i<labels.Length;i++){
      cells[i+1,0]=labels[i];
      for(int j=0;j<names.Length;j++)cells[i+1,j+1]=values[j][i];
     }
     sheet.Range["A1","A"+end].NumberFormat="@";sheet.Range["A1",col+"1"].NumberFormat="@";
     sheet.Range["A1",col+end].Value2=cells;
     chart.SetSourceData("='"+((string)sheet.Name).Replace("'","''")+"'!$A$1:$"+col+"$"+end,2);
     ready=true;
    }finally{
     // This is the workbook of the chart we just inserted. No application
     // shutdown or access to the user's other workbooks.
     book.Close(ready);
    }
    chart.HasLegend=names.Length>1||type==5;
    chart.HasTitle=title.Length>0;if(title.Length>0)chart.ChartTitle.Text=title;
    Require((int)chart.SeriesCollection().Count==series.Length);
    for(int j=0;j<series.Length;j++){
     dynamic s=chart.SeriesCollection(j+1);
     Require((string)s.Name==names[j]);
     // VARIANT SAFEARRAYs from Word commonly start at 1, not 0.
     object data=s.Values;
     Array numbers=data as Array;
     Require(numbers!=null&&numbers.Rank==1&&numbers.Length==labels.Length);
     for(int i=0;i<labels.Length;i++){
      double n=Convert.ToDouble(numbers.GetValue(numbers.GetLowerBound(0)+i),CultureInfo.InvariantCulture);
      Require(Math.Abs(n-values[j][i])<=Math.Max(1,Math.Abs(n))*1e-12);
     }
    }
   };
  }
 }
}
