using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Xml.Linq;
using Args=System.Collections.Generic.Dictionary<string,object>;

namespace PagePilot {
 internal static partial class WordFigures {
  static dynamic Child(dynamic obj,int index){
   Require(index>=1);
   if((int)obj.Type==20){Require(index<=(int)obj.CanvasItems.Count);return obj.CanvasItems[index];}
   Require((int)obj.Type==6&&index<=(int)obj.GroupItems.Count);
   return obj.GroupItems[index];
  }
  internal static Action Arrange(dynamic doc,dynamic obj,string operation,Args p,object[] targets){
   if(operation=="vector_style"){
    dynamic shape=p.ContainsKey("index")?Child(obj,(int)p["index"]):obj;
    var apply=Appearance((Args)p["style"]);
    return ()=>apply(shape);
   }
   if(operation=="ungroup"){
    dynamic group=p.ContainsKey("index")?Child(obj,(int)p["index"]):obj;
    Require((int)group.Type==6);
    int n=group.GroupItems.Count;Require(n>=2&&n<=96);
    return ()=>{dynamic result=group.Ungroup();Require((int)result.Count==n);};
   }
   bool children=p.ContainsKey("indices");
   Require(children==(targets==null));
   dynamic collection=children?obj.CanvasItems:doc.Shapes;
   var set=new List<object>();
   var indices=new List<object>();
   if(children){
    Require((int)obj.Type==20);
    foreach(int index in (ArrayList)p["indices"]){set.Add((object)Child(obj,index));indices.Add(index);}
   }else{
    var map=new Dictionary<int,int>();
    int count=collection.Count;
    for(int i=1;i<=count;i++)map.Add((int)collection[i].ID,i);
    foreach(dynamic shape in targets){set.Add((object)shape);indices.Add(map[(int)shape.ID]);}
   }
   Require(set.Count>=2&&set.Count<=80&&indices.Distinct().Count()==set.Count);
   if(operation=="group"){
    return ()=>{
     dynamic selection=collection.Range(indices.ToArray());
     Require((int)selection.Count==set.Count);
     dynamic group=selection.Group();
     Require((int)group.Type==6&&(int)group.GroupItems.Count==set.Count);
    };
   }
   Require(operation=="align"||operation=="distribute");
   bool align=operation=="align";
   int mode=align?Pick(p["mode"],"left center right top middle bottom"):Pick(p["mode"],"horizontal vertical");
   bool vertical=align?mode>=3:mode==1;
   if(!align)Require(set.Count>=3);
   // Word can reject ShapeRange.Distribute within a drawing canvas.
   // Place objects by equal gaps, keeping both outside edges fixed.
   // Some Word builds return CanvasItems.Left/Top in 1/20 pt while
   // Width, Height and IncrementLeft/Top still take points. Calibrate using
   // the native DrawingML transform, and verify the physical result.
   double scale=1;
   if(children){
    var xml=XDocument.Parse((string)doc.WordOpenXML);
    string name=obj.Name;
    var container=xml.Descendants(C+"wpc").Single(c=>(string)c.Ancestors(WP+"anchor").FirstOrDefault()?.Element(WP+"docPr")?.Attribute("name")==name);
    foreach(object raw in indices){
     int index=(int)raw;
     var child=container.Elements().Where(e=>e.Name==S+"wsp"||e.Name.LocalName=="grpSp").ElementAt(index-1);
     var off=child.Descendants(A+"xfrm").First().Element(A+"off");
     double pt=(long)off.Attribute(vertical?"y":"x")/12700d;
     if(Math.Abs(pt)<1)continue;
     dynamic shape=collection[index];
     double value=vertical?(float)shape.Top:(float)shape.Left;
     scale=Math.Abs(value*20-pt)<Math.Abs(value-pt)?20:1;
     Require(Math.Abs(value*scale-pt)<1.01);break;
    }
   }
   double Position(dynamic s)=>scale*(vertical?(float)s.Top:(float)s.Left);
   double Size(dynamic s)=>vertical?(float)s.Height:(float)s.Width;
   var ordered=set.OrderBy(s=>Position(s)).ToArray();
   foreach(dynamic s in ordered){
    Require(Math.Abs(Position(s))<20000&&Size(s)>0);
    if(!children)Require(vertical?(int)s.RelativeVerticalPosition==(int)obj.RelativeVerticalPosition:
     (int)s.RelativeHorizontalPosition==(int)obj.RelativeHorizontalPosition);
   }
   double start=Position(ordered.First()),end=ordered.Max(s=>Position(s)+Size(s));
   double gap=(end-start-ordered.Sum(s=>Size(s)))/(ordered.Length-1);
   if(!align)Require(gap>=0);
   double cursor=start;
   var moves=new List<Tuple<object,double>>();
   foreach(object item in ordered){
    double dest=align?start+(end-start-Size(item))*(mode%3)/2:cursor;
    moves.Add(Tuple.Create(item,dest));
    cursor+=Size(item)+gap;
   }
   return ()=>{
    foreach(var move in moves){
     dynamic shape=move.Item1;
     float delta=(float)(move.Item2-Position(shape));
     if(Math.Abs(delta)>.01){
      if(vertical)shape.IncrementTop(delta);else shape.IncrementLeft(delta);
     }
    }
    foreach(var move in moves)Require(Math.Abs(Position(move.Item1)-move.Item2)<1.0);
   };
  }
 }
}
