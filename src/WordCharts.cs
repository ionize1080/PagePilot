using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using Args=System.Collections.Generic.Dictionary<string,object>;

namespace PagePilot {
 internal static partial class WordFigures {
  const int MaxPoints=1024, MaxSeries=16;
  static readonly Dictionary<string,int> ChartTypes=new Dictionary<string,int>{
   {"column",51},{"line",4},{"bar",57},{"pie",5},{"stacked_column",52},{"stacked_bar",58},
   {"doughnut",-4120},{"scatter",-4169},{"area",1},{"combo",51}
  };
  static readonly Dictionary<string,int> Legends=new Dictionary<string,int>{
   {"bottom",-4107},{"top",-4160},{"left",-4131},{"right",-4152},{"none",0}
  };
  internal static object ChartSchema()=>new{
   types=ChartTypes.Keys,
   properties="Use kind=chart_schema for extended attributes. Write chart_format parameters.properties, then inspect kind=chart with scope.chart_properties to read specific keys.",
   data="categories: 1..1024 strings (scatter: numeric X values), series: 1..16 {name,values,...style}. Pie: one series. Combo: columns on primary axis, last series line on secondary axis.",
   chart_format="On create or edit: title, chart_style (1..48), legend_position (bottom/top/left/right/none), x_axis, y_axis, secondary_y_axis, data_labels, label_format, percentage, series. For edit, series=[{index,...style}] (1-based).",
   axis="Object with title, gridlines (bool), number_format, min, max, major_unit. Scale only on value or scatter X axes. Empty title removes it.",
   series_style="index, fill_color and line_color (#RRGGBB), data_labels (bool), label_position (outside_end, inside_end, inside_base, center, above, below, left, right, best_fit as applicable), label_format, percentage (pie/doughnut shares).",
   series_set="index, name, values and categories, optionally style fields. On verified PagePilot inline charts, including reopened charts with unchanged workbooks, use {categories,series:[{index,name,values,...style}]}. Supply every series to change shared categories or point count. Reinspect after editing."
  };
  static double ChartNumber(object x){
   Require(x is int||x is long||x is double||x is decimal||x is float);
   double n=Convert.ToDouble(x,CultureInfo.InvariantCulture);
   Require(Math.Abs(n)<=1e100);return n;
  }
  static double[] Numbers(Args s)=>((ArrayList)s["values"]).Cast<object>().Select(ChartNumber).ToArray();
  static object[] Categories(Args p,bool scatter)=>((ArrayList)p["categories"]).Cast<object>()
   .Select(x=>scatter?(object)ChartNumber(x):x is string?Label(x):ChartNumber(x).ToString(CultureInfo.InvariantCulture)).ToArray();
  static bool Near(double a,double b)=>Math.Abs(a-b)<=Math.Max(1,Math.Abs(b))*1e-12;
  // Word commonly returns one-based SAFEARRAYs; scalar data can occur for a single point.
  static object[] Points(object a)=>a is Array list?list.Cast<object>().ToArray():new[]{a};
  // Balance only the Excel proxies obtained for our embedded data sheet.
  // A late release on the Word STA can wait for the Excel server at shutdown.
  sealed class ChartBook : IDisposable {
   readonly Stack<object> children=new Stack<object>();
   readonly dynamic book, sheet;
   internal bool Save;
   dynamic Own(object value){children.Push(value);return value;}
   internal ChartBook(object workbook){
    book=workbook;
    try{
     dynamic sheets=Own(book.Worksheets);
     sheet=Own(sheets[1]);
    }catch{Dispose();throw;}
   }
   internal void Clear(){Own(sheet.UsedRange).ClearContents();}
   internal dynamic Range(string a,string b)=>Own(sheet.Range[a,b]);
   internal string Source(string last,int rows)=>"='"+((string)sheet.Name).Replace("'","''")+"'!$A$1:$"+last+"$"+rows;
   public void Dispose(){
    try{
     using(new WordTiming("chart.releaseChildren"))
      while(children.Count>0)Marshal.ReleaseComObject(children.Pop());
    }finally{
     try{using(new WordTiming("chart.close"))book.Close(Save);}
     finally{using(new WordTiming("chart.releaseBook"))Marshal.ReleaseComObject((object)book);}
    }
   }
  }
  static bool SameLabels(object raw,object[] labels){
   var actual=Points(raw);
   return actual.Length==labels.Length&&labels.Select((x,i)=>x is double n?
    Near(Convert.ToDouble(actual[i],CultureInfo.InvariantCulture),n):Equals(x,Convert.ToString(actual[i],CultureInfo.InvariantCulture))).All(v=>v);
  }
  static void VerifySeries(dynamic s,string name,double[] values,object[] labels){
   var data=Points((object)s.Values);
   Require((string)s.Name==name);
   Require(data.Length==values.Length&&SameLabels((object)s.XValues,labels));
   for(int i=0;i<data.Length;i++)Require(Near(Convert.ToDouble(data[i],CultureInfo.InvariantCulture),values[i]));
  }
  static void Keys(Args p,string keys){
   var allowed=keys.Split(' ');Require(p.Keys.All(allowed.Contains));
  }
  static Action<dynamic> AxisStyle(Args p,bool numeric){
   Keys(p,"min max major_unit title gridlines number_format");
   Require(p.Count>0);
   double? Number(string key)=>p.ContainsKey(key)?ChartNumber(p[key]):(double?)null;
   var min=Number("min");var max=Number("max");var unit=Number("major_unit");
   Require(numeric||!(min.HasValue||max.HasValue||unit.HasValue));
   Require(!(min>=max)&&!(unit<=0));
   string title=p.ContainsKey("title")?(Equals(p["title"],"")?"":Text(p["title"],160)):null;
   string format=p.ContainsKey("number_format")?Text(p["number_format"]):null;
   bool? grid=p.ContainsKey("gridlines")?(bool)p["gridlines"]:(bool?)null;
   return axis=>{
    if(title!=null){
     axis.HasTitle=title.Length>0;
     if(title.Length>0)axis.AxisTitle.Text=title;
    }
    if(grid.HasValue)axis.HasMajorGridlines=grid.Value;
    if(min.HasValue&&max.HasValue&&(double)axis.MaximumScale<=min.Value)axis.MaximumScale=max.Value;
    if(min.HasValue)axis.MinimumScale=min.Value;
    if(max.HasValue)axis.MaximumScale=max.Value;
    if(unit.HasValue)axis.MajorUnit=unit.Value;
    if(format!=null)axis.TickLabels.NumberFormat=format;
    if(min.HasValue)Require(Near((double)axis.MinimumScale,min.Value));
    if(max.HasValue)Require(Near((double)axis.MaximumScale,max.Value));
    if(unit.HasValue)Require(Near((double)axis.MajorUnit,unit.Value));
    if(grid.HasValue)Require((bool)axis.HasMajorGridlines==grid.Value);
    if(!string.IsNullOrEmpty(title))Require((string)axis.AxisTitle.Text==title);
   };
  }
  const string LabelKeys="data_labels label_format label_position percentage";
  static readonly Dictionary<string,int> LabelPositions=new Dictionary<string,int>{
   {"above",0},{"below",1},{"outside_end",2},{"inside_end",3},{"inside_base",4},
   {"center",-4108},{"left",-4131},{"right",-4152},{"best_fit",5}};
  const string StyleKeys="fill_color line_color "+LabelKeys;
  static Action<dynamic> SeriesStyle(Args p,int type){
   int? fill=p.ContainsKey("fill_color")?RGB(p["fill_color"]):(int?)null;
   int? line=p.ContainsKey("line_color")?RGB(p["line_color"]):(int?)null;
   bool? labels=p.ContainsKey("data_labels")?(bool)p["data_labels"]:(bool?)null;
   bool? percent=p.ContainsKey("percentage")?(bool)p["percentage"]:(bool?)null;
   string format=p.ContainsKey("label_format")?Text(p["label_format"]):null;
   int? position=p.ContainsKey("label_position")?LabelPositions[(string)p["label_position"]]:(int?)null;
   if(percent.HasValue||format!=null||position.HasValue){Require(labels!=false);labels=true;}
   if(percent.HasValue)Require(type==5||type==-4120);
   return s=>{
    if(fill.HasValue){
     dynamic f=s.Format.Fill;f.Visible=-1;f.Solid();f.ForeColor.RGB=fill.Value;
     Require(((int)f.ForeColor.RGB&0xffffff)==fill.Value);
    }
    if(line.HasValue){
     dynamic l=s.Format.Line;l.Visible=-1;l.ForeColor.RGB=line.Value;
     Require(((int)l.ForeColor.RGB&0xffffff)==line.Value);
    }
    if(labels.HasValue){
     bool previously=(bool)s.HasDataLabels;
     if(previously!=labels.Value)s.HasDataLabels=labels.Value;
     if(labels.Value){
      dynamic d=s.DataLabels();
      if(percent.HasValue){d.ShowPercentage=percent.Value;d.ShowValue=!percent.Value;}
      if(format!=null){d.NumberFormatLinked=false;d.NumberFormat=format;}
      if(position.HasValue){d.Position=position.Value;Require((int)d.Position==position.Value);}
      else if(!previously){
       int actual=(int)s.ChartType;
       try{
        if(actual==51||actual==57)d.Position=2;
        if(actual==4||actual==-4169)d.Position=0;
       }catch(COMException){} // Preserve Word's default for unsupported variants.
      }
     }
     Require((bool)s.HasDataLabels==labels.Value);
    }
   };
  }
  static Action<dynamic> ChartFormat(Args p,int type,int count,bool combo,bool create){
   Keys(p,(create?"type categories ":"")+"title chart_style legend_position x_axis y_axis secondary_y_axis series properties "+LabelKeys);
   var actions=new List<Action<dynamic>>();
   if(p.ContainsKey("chart_style")){
    int style=(int)p["chart_style"];Require(style>=1&&style<=48);
    actions.Add(c=>c.ChartStyle=style);
   }
   if(!create&&p.ContainsKey("title")){
    string title=Equals(p["title"],"")?"":Text(p["title"],160);
    actions.Add(c=>{c.HasTitle=title!="";if(title!="")c.ChartTitle.Text=title;});
   }
   if(p.ContainsKey("legend_position")){
    int pos=Legends[(string)p["legend_position"]];
    actions.Add(c=>{c.HasLegend=pos!=0;if(pos!=0)c.Legend.Position=pos;});
   }
   foreach(string key in new[]{"x_axis","y_axis","secondary_y_axis"}){
    if(!p.ContainsKey(key))continue;
    int group=key=="secondary_y_axis"?2:1,axis=key=="x_axis"?1:2;
    Require(type!=5&&type!=-4120&&(group==1||combo));
    var apply=AxisStyle((Args)p[key],axis==2||type==-4169);
    actions.Add(c=>apply(c.Axes(axis,group)));
   }
   if(LabelKeys.Split(' ').Any(p.ContainsKey)){
    var labels=SeriesStyle(p,type);
    actions.Add(c=>{for(int i=1;i<=count;i++)labels(c.SeriesCollection(i));});
   }
   if(p.ContainsKey("series")){
    var seen=new HashSet<int>();
    foreach(Args item in (ArrayList)p["series"]){
     Keys(item,(create?"name values ":"index ")+StyleKeys);
     int index=create?seen.Count+1:(int)item["index"];
     Require(index>=1&&index<=count&&seen.Add(index));
     if(!create)Require(item.Count>1);
     var style=SeriesStyle(item,type);
     actions.Add(c=>style(c.SeriesCollection(index)));
    }
   }
   if(p.ContainsKey("properties"))actions.Add(PropertyChanges((Args)p["properties"]));
   Require(create||actions.Count>0);
   return c=>{foreach(var apply in actions)apply(c);};
  }
  // Only charts created by this host in this open document may reopen their
  // own data sheet. Never use ActiveWorkbook, follow links or activate OLE.
  sealed class OwnedChart {
   public object Inline,Chart;
   public ChartPackage Package;
   public bool Reopened;
  }
  static readonly ConditionalWeakTable<object,List<OwnedChart>> CreatedCharts=new ConditionalWeakTable<object,List<OwnedChart>>();
  static readonly ConditionalWeakTable<object,OwnedChart> InspectedCharts=new ConditionalWeakTable<object,OwnedChart>();
  static object Anchor(object inline){
   object chart=((dynamic)inline).Chart;
   InspectedCharts.Remove(chart);
   InspectedCharts.Add(chart,new OwnedChart{Inline=inline,Chart=chart});
   return chart;
  }
  static void RememberChart(object doc,object inline,object chart,ChartPackage package){
   var charts=CreatedCharts.GetOrCreateValue(doc);
   if(charts.Count>=128)charts.RemoveAt(0);
   charts.Add(new OwnedChart{Inline=inline,Chart=chart,Package=package});
  }
  // Index live ranges lazily within one enumeration. No character position
  // survives a request. Verify identity before reusing a cached COM chart.
  internal sealed class ChartPage {
   readonly Dictionary<int,OwnedChart> positions=new Dictionary<int,OwnedChart>();
   int? cursor;
   internal object Resolve(object doc,dynamic inline){
    if(!CreatedCharts.TryGetValue(doc,out var charts))return Anchor((object)inline);
    dynamic target=inline.Range;
    if((int)target.StoryType!=1)return inline.Chart;
    int pos=target.Start;
    cursor??=charts.Count;
    while(!positions.ContainsKey(pos)&&cursor>0){
     int i=(int)--cursor;
     try{
      var entry=charts[i];
      int start=((dynamic)entry.Inline).Range.Start;
      if(!positions.ContainsKey(start))positions[start]=entry;
     }catch(COMException){charts.RemoveAt(i);}
    }
    if(positions.TryGetValue(pos,out var current)){
     try{
      dynamic owner=current.Inline;
      if((int)owner.HasChart!=0&&(bool)owner.Range.IsEqual(target)){
       int count=((dynamic)current.Chart).SeriesCollection().Count;
       return current.Chart;
      }
     }catch(COMException){positions.Remove(pos);}
    }
    return Anchor((object)inline);
   }
  }
  sealed class SeriesChange {
   public int Index;
   public string Name;
   public double[] Data;
   public Action<dynamic> ApplyStyle;
  }
  static Action EditSeriesBatch(object document,OwnedChart owner,int type,int count,Args p){
   Keys(p,"categories series");
   Require(owner?.Package!=null&&count>=1&&count<=MaxSeries&&!(bool)((dynamic)document).TrackRevisions);
   dynamic chart=owner.Chart;
   Require(!(bool)chart.ChartData.IsLinked);
   var labels=Categories(p,type==-4169);
   var input=(ArrayList)p["series"];
   Require(input.Count>=1&&input.Count<=count&&labels.Length>=1&&labels.Length<=MaxPoints);
   var seen=new HashSet<int>();
   var changes=new List<SeriesChange>();
   foreach(Args item in input){
    Keys(item,"index name values "+StyleKeys);
    int i=(int)item["index"];
    Require(i>=1&&i<=count&&seen.Add(i));
    dynamic original=chart.SeriesCollection(i);
    var data=Numbers(item);
    Require(data.Length==labels.Length&&(input.Count==count||Points((object)original.Values).Length==data.Length));
    if(input.Count!=count)Require(SameLabels((object)original.XValues,labels));
    changes.Add(new SeriesChange{Index=i,Name=item.ContainsKey("name")?Label(item["name"]):(string)original.Name,
     Data=data,ApplyStyle=SeriesStyle(item,type)});
   }
   return ()=>{
    Require(owner.Package.Update(document,owner,count,changes,labels));
    foreach(var change in changes){
     dynamic s=((dynamic)owner.Chart).SeriesCollection(change.Index);
     change.ApplyStyle(s);
     VerifySeries(s,change.Name,change.Data,labels);
    }
    ObjectTools.Hash(document);
   };
  }
  internal static Action EditChart(dynamic doc,dynamic chart,string operation,Args p){
   int count=chart.SeriesCollection().Count;
   int type=chart.ChartType;
   if(operation=="chart_format"){
    bool secondary=false;
    if(p.ContainsKey("secondary_y_axis"))
     for(int i=1;i<=count;i++)if((int)chart.SeriesCollection(i).AxisGroup==2)secondary=true;
    var format=ChartFormat(p,type,count,secondary,false);
    return ()=>format(chart);
   }
   var owner=CreatedCharts.TryGetValue((object)doc,out var charts)?charts.FirstOrDefault(x=>ReferenceEquals(x.Chart,(object)chart)):null;
   if(operation=="series_set"&&owner==null&&InspectedCharts.TryGetValue((object)chart,out var inspected)&&
       count>=1&&count<=MaxSeries&&!(bool)chart.ChartData.IsLinked&&!(bool)doc.TrackRevisions){
    var matched=ChartPackage.Recognize(inspected,type,count);
    if(matched!=null){
     inspected.Package=matched;
     RememberChart((object)doc,inspected.Inline,inspected.Chart,matched);
     owner=CreatedCharts.GetOrCreateValue((object)doc).Last();
     owner.Reopened=true;
    }
   }
   if(operation=="series_set"&&p.ContainsKey("series"))return EditSeriesBatch((object)doc,owner,type,count,p);
   int index=p.ContainsKey("index")?(int)p["index"]:1;
   Require(index>0&&index<=count+(operation=="series_set"?1:0));
   Keys(p,(operation=="series_set"?"name values categories ":"")+"index "+StyleKeys);
   var style=SeriesStyle(p,type);
   if(operation=="series_style"){
    Require(StyleKeys.Split(' ').Any(p.ContainsKey));
    return ()=>style(chart.SeriesCollection(index));
   }
   Require(!(bool)chart.ChartData.IsLinked);
   var data=Numbers(p);var labels=Categories(p,type==-4169);
   Require(data.Length>=1&&data.Length==labels.Length&&data.Length<=10000);
   string name=p.ContainsKey("name")?Label(p["name"]):index<=count?(string)chart.SeriesCollection(index).Name:"Series";
   // A literal COM array here would sever the series' workbook formula.
   // Rebuild the source and cache together or reject before a partial edit.
   if(owner?.Package!=null){
    Require(data.Length<=MaxPoints&&(index<=count||owner.Package.CanAppend));
    if(count>1||index>count)Require(SameLabels((object)chart.SeriesCollection(1).XValues,labels));
    var update=new SeriesChange{Index=index,Name=name,Data=data};
    return ()=>{
     Require(owner.Package.Update((object)doc,owner,count,new[]{update},labels));
     dynamic updated=((dynamic)owner.Chart).SeriesCollection(index);
     style(updated);
     VerifySeries(updated,name,data,labels);
     ObjectTools.Hash(doc);
    };
   }
   bool updateSheet=owner!=null&&index<=count&&count<=MaxSeries&&Points((object)chart.SeriesCollection(index).Values).Length==data.Length&&
    (count==1||SameLabels((object)chart.SeriesCollection(index).XValues,labels));
   return ()=>{
    dynamic s;
    if(updateSheet){
     Require(!owner.Reopened);
     owner.Package=null;
     s=chart.SeriesCollection(index);
     // Keep the range formulas. Replacing them with literal arrays on
     // Office 2019 can leave Word unable to export the next Flat OPC.
     dynamic book;
     using(new WordTiming("chart.reopen"))book=chart.ChartData.Workbook;
     using(var sheet=new ChartBook((object)book)){
      string col=((char)('A'+index)).ToString();
      var values=new object[data.Length+1,1];
      values[0,0]=name;
      for(int j=0;j<data.Length;j++)values[j+1,0]=data[j];
      sheet.Range(col+"1",col+(data.Length+1)).Value2=values;
      if(count==1&&!SameLabels((object)s.XValues,labels)){
       var x=new object[labels.Length,1];
       for(int j=0;j<labels.Length;j++)x[j,0]=labels[j];
       sheet.Range("A2","A"+(labels.Length+1)).Value2=x;
      }
      string last=((char)('A'+count)).ToString();
      chart.SetSourceData(sheet.Source(last,data.Length+1),2);
      sheet.Save=true;
     }
    }else{
     // Existing charts: use VARIANT arrays and leave unmodified source
     // references in place. Never activate their embedded workbooks.
     if(owner!=null)owner.Package=null;
     s=index>count?chart.SeriesCollection().NewSeries():chart.SeriesCollection(index);
     if((string)s.Name!=name)s.Name=name;
     s.Values=data.Cast<object>().ToArray();
     if(index>count||!SameLabels((object)s.XValues,labels))s.XValues=labels;
    }
    s=chart.SeriesCollection(index);
    style(s);
    VerifySeries(s,name,data,labels);
    ObjectTools.Hash(doc);
   };
  }
  static string Hex(int color)=>string.Format("#{0:X2}{1:X2}{2:X2}",color&255,(color>>8)&255,(color>>16)&255);
  internal static void DescribeChart(dynamic chart,Args values,List<string> unavailable){
   var series=new List<Args>();values["series"]=series;
   try{
    int n=chart.SeriesCollection().Count;
    for(int i=1;i<=n;i++){
     dynamic s=chart.SeriesCollection(i);var item=new Args{{"index",i}};series.Add(item);
     void Read(string key,Func<object> get){
      try{item[key]=get();}catch{unavailable.Add("series."+i+"."+key);}
     }
     Read("name",()=>(string)s.Name);Read("values",()=>Points((object)s.Values));
     Read("categories",()=>Points((object)s.XValues));Read("type",()=>(int)s.ChartType);
     Read("axis_group",()=>(int)s.AxisGroup);Read("data_labels",()=>(bool)s.HasDataLabels);
     Read("fill_color",()=>Hex((int)s.Format.Fill.ForeColor.RGB));Read("line_color",()=>Hex((int)s.Format.Line.ForeColor.RGB));
     if(item.TryGetValue("data_labels",out var enabled)&&Equals(enabled,true)){
      Read("label_format",()=>(string)s.DataLabels().NumberFormat);
      Read("label_position",()=>{
       int pos=(int)s.DataLabels().Position;
       return LabelPositions.FirstOrDefault(p=>p.Value==pos).Key;
      });
      if(item.TryGetValue("type",out var t)&&(Equals(t,5)||Equals(t,-4120)))Read("percentage",()=>(bool)s.DataLabels().ShowPercentage);
     }
    }
   }catch{unavailable.Add("series");}
   values.TryGetValue("ChartType",out var chartType);
   if(Equals(chartType,5)||Equals(chartType,-4120))return;
   foreach(string key in new[]{"x_axis","y_axis","secondary_y_axis"}){
    int group=key=="secondary_y_axis"?2:1,kind=key=="x_axis"?1:2;
    if(group==2&&!series.Any(s=>s.TryGetValue("axis_group",out var g)&&Equals(g,2)))continue;
    try{
     dynamic a=chart.Axes(kind,group);
     var axis=new Args();values[key]=axis;
     axis["title"]=(bool)a.HasTitle?(string)a.AxisTitle.Text:"";
     axis["gridlines"]=(bool)a.HasMajorGridlines;
     if(kind==2||Equals(chartType,-4169)){
      axis["min"]=(double)a.MinimumScale;axis["max"]=(double)a.MaximumScale;axis["major_unit"]=(double)a.MajorUnit;
     }
     axis["number_format"]=(string)a.TickLabels.NumberFormat;
    }catch{unavailable.Add(key);}
   }
  }
 }
}
