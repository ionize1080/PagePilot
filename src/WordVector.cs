using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Xml.Linq;
using Args=System.Collections.Generic.Dictionary<string,object>;

namespace PagePilot {
 internal static partial class WordFigures {
  static readonly string[] Presets={"rect","roundRect","ellipse","diamond","triangle","rtTriangle","parallelogram","hexagon",
   "octagon","trapezoid","star5","pentagon","chevron","rightArrow","leftArrow","upArrow","downArrow","leftRightArrow",
   "arc","pie","can","cloud","heart","plus","donut","cube","bracketPair","bracePair","wedgeRectCallout","text",
   "flowChartDocument","flowChartInputOutput","flowChartTerminator","flowChartDecision","flowChartProcess","flowChartDelay"};
  static Canvas Vector(Args p,double maxWidth,double maxHeight){
   var c=new Canvas{Width=Point(p["width"],24,maxWidth),Height=Point(p["height"],24,maxHeight)};
   var items=(ArrayList)p["items"];Require(items.Count>0&&items.Count<=80);
   int budget=1024;
   foreach(Args v in items){
    string type=(string)v["type"];
    string label=v.ContainsKey("text")?Text(v["text"],512):"";
    string stroke=type=="text"?"none":"375877";
    double x,y,w,h;
    XElement path=null;
    if(type=="path"||type=="polyline"){
     // Each coordinate is absolute within the canvas. The first pair starts
     // the path. Remaining entries are endpoints or cubic control triples.
     var raw=(ArrayList)v["points"];
     Require(raw.Count>=2&&raw.Count<=256&&(budget-=raw.Count)>=0&&label=="");
     var points=new List<double[]>();
     foreach(ArrayList step in raw){
      Require(step.Count==2||type=="path"&&points.Count>0&&step.Count==6);
      points.Add(step.Cast<object>().Select((n,i)=>Point(n,0,i%2==0?c.Width:c.Height)).ToArray());
     }
     var xs=points.SelectMany(row=>row.Where((_,i)=>i%2==0)).ToList();
     var ys=points.SelectMany(row=>row.Where((_,i)=>i%2==1)).ToList();
     x=xs.Min();y=ys.Min();w=Math.Max(0.01,xs.Max()-x);h=Math.Max(0.01,ys.Max()-y);
     Require(w>0.01||h>0.01);
     var trace=El(A+"path",Attr("w",Emu(w)),Attr("h",Emu(h)));
     for(int i=0;i<points.Count;i++){
      double[] step=points[i];
      var op=El(A+(i==0?"moveTo":step.Length==2?"lnTo":"cubicBezTo"));
      for(int j=0;j<step.Length;j+=2)op.Add(El(A+"pt",Attr("x",Emu(step[j]-x)),Attr("y",Emu(step[j+1]-y))));
      trace.Add(op);
     }
     if(v.ContainsKey("closed")&&(bool)v["closed"])trace.Add(El(A+"close"));
     path=El(A+"custGeom",El(A+"avLst"),El(A+"gdLst"),El(A+"ahLst"),El(A+"cxnLst"),
      El(A+"rect",Attr("l","l"),Attr("t","t"),Attr("r","r"),Attr("b","b")),El(A+"pathLst",trace));
    }else{
     x=Point(v["x"],0,c.Width);y=Point(v["y"],0,c.Height);
     if(type=="line"||type=="arrow"){
      w=Point(v["x2"],0,c.Width)-x;h=Point(v["y2"],0,c.Height)-y;
      Require((w!=0||h!=0)&&label=="");
     }else{
      Require(Presets.Contains(type));
      w=Point(v["width"],1,c.Width-x);h=Point(v["height"],1,c.Height-y);
      if(type=="text")Require(label.Length>0);
     }
    }
    int index=c.Add(type=="arrow"?"line":type,x,y,w,h,label,stroke:stroke,arrow:type=="arrow",path:path);
    if(v.ContainsKey("style"))c.Styles.Add(index,Appearance((Args)v["style"]));
   }
   return c;
  }
 }
}
