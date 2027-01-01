using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Web.Script.Serialization;
using Args=System.Collections.Generic.Dictionary<string,object>;

namespace PagePilot {
 internal static partial class WordFigures {
  // The shared list contains scalar formatting properties only. Collection
  // access and navigation are explicit; do not accept arbitrary COM paths.
  static readonly Lazy<Dictionary<string,string[]>> ChartKeys=new Lazy<Dictionary<string,string[]>>(()=>{
   using(var reader=new StreamReader(typeof(WordFigures).Assembly.GetManifestResourceStream("PagePilot.OfficeProperties"))){
    var data=new JavaScriptSerializer().Deserialize<Dictionary<string,string>>(reader.ReadToEnd());
    foreach(var k in "pivot field metric item cache box".Split(' '))data.Remove(k);
    return data.ToDictionary(k=>k.Key,k=>k.Value.Split(' ').Where(s=>!s.Contains("FieldButtons")&&s!="ShowExpandCollapseEntireFieldButtons").ToArray());
   }
  });
  internal static object ChartProperties()=>new{
   properties=ChartKeys.Value,
   targets="chart, title, legend, area, plot, data_table, group:1, series:1, point:1:2, labels:1, label:1:2, bars:1, trendline:1:1. Axis targets: x_axis, y_axis, secondary_x_axis, secondary_y_axis and .title, .major, .minor suffixes.",
   syntax="1-based. Add applicable line/fill/font keys on each target, TickLabels.Font.* on axes. Native enums are integers. Enable elements before styling. Set parameters.properties={\"group:1\":{\"GapWidth\":80}}. Read scope.chart_properties={\"group:1\":[\"GapWidth\"]}. Check unavailableProperties."
  };
  static string TargetKind(string selector){
   var parts=selector.Split(':');
   var kind=parts[0];
   if(parts.Length==1){
    var sub=kind.Split('.');
    if(new[]{"x_axis","y_axis","secondary_x_axis","secondary_y_axis"}.Contains(sub[0])){
     if(sub.Length==1)return "axis";
     Require(sub.Length==2&&new[]{"title","major","minor"}.Contains(sub[1]));
     return sub[1]=="title"?"title":"line";
    }
    Require(new[]{"chart","title","legend","area","plot","data_table"}.Contains(kind));
   }else{
    Require(parts.Length==2&&new[]{"series","labels","group","bars"}.Contains(kind)||
            parts.Length==3&&new[]{"point","label","trendline"}.Contains(kind));
    foreach(string index in parts.Skip(1))Require(int.TryParse(index,out var n)&&n>=1&&n<=100000);
   }
   return kind;
  }
  static void CheckChartKey(string selector,string name){
   string kind=TargetKind(selector);
   var keys=ChartKeys.Value;
   Require(keys[kind].Contains(name)||keys["fill"].Contains(name)||keys["font"].Contains(name)||keys["line"].Contains(name)||
    kind=="axis"&&name.StartsWith("TickLabels.",StringComparison.Ordinal)&&keys["font"].Contains(name.Substring(11)));
  }
  static object ChartTarget(dynamic c,string selector){
   var p=selector.Split(':');int i=p.Length>1?int.Parse(p[1]):0,j=p.Length>2?int.Parse(p[2]):0;
   switch(p[0]){
    case "chart":return c;
    case "area":return c.ChartArea;
    case "plot":return c.PlotArea;
    case "title":return c.ChartTitle;
    case "legend":return c.Legend;
    case "data_table":return c.DataTable;
    case "group":return c.ChartGroups(i);
    case "series":return c.SeriesCollection(i);
    case "point":return c.SeriesCollection(i).Points(j);
    case "labels":return c.SeriesCollection(i).DataLabels();
    case "label":return c.SeriesCollection(i).Points(j).DataLabel;
    case "bars":return c.SeriesCollection(i).ErrorBars;
    case "trendline":return c.SeriesCollection(i).Trendlines(j);
   }
   dynamic axis=c.Axes(selector.Contains("x_axis")?1:2,selector.StartsWith("secondary_")?2:1);
   if(selector.EndsWith(".title"))return axis.AxisTitle;
   if(selector.EndsWith(".major"))return axis.MajorGridlines;
   if(selector.EndsWith(".minor"))return axis.MinorGridlines;
   return axis;
  }
  internal static Args ReadChartProperties(object chart,Args request,List<string> unavailable){
   var result=new Args();
   Require(request.Count<=128);
   foreach(var entry in request){
    var row=new Args();result[entry.Key]=row;
    foreach(string key in (ArrayList)entry.Value){
     CheckChartKey(entry.Key,key);
     try{
      var value=ObjectTools.Get(ChartTarget(chart,entry.Key),key);
      Require(value is IConvertible);row[key]=value;
     }catch{unavailable.Add(entry.Key+"."+key);}
    }
   }
   return result;
  }
  static Action<dynamic> PropertyChanges(Args properties){
   Require(properties.Count>0&&properties.Count<=128);
   var actions=new List<Action<object>>();
   foreach(var entry in properties){
    var patch=(Args)entry.Value;
    Require(patch.Count>0);
    foreach(var prop in patch){
     string key=prop.Key;
     CheckChartKey(entry.Key,key);
     object value=prop.Value;
     if(value is string text){
      Require(text.Length<=512&&!text.TrimStart().StartsWith("=")&&!text.Contains("\0"));
      if(key.EndsWith(".RGB")||key.EndsWith("Color"))value=RGB(text);
     }else if(!(value is bool))ChartNumber(value);
     actions.Add(chart=>{
      var target=ChartTarget(chart,entry.Key);
      ObjectTools.Set(target,key,value);
      var actual=ObjectTools.Get(target,key);
      if(value is bool||value is string)Require(Equals(value,actual));
      else Require(Math.Abs(Convert.ToDouble(value)-Convert.ToDouble(actual))<=0.001);
     });
    }
   }
   return c=>{foreach(var action in actions)action((object)c);};
  }
 }
}
