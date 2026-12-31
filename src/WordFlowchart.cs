using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using System.Text.RegularExpressions;
using Args=System.Collections.Generic.Dictionary<string,object>;

namespace PagePilot {
 internal static partial class WordFigures {
  sealed class Vertex{
   internal string Id,Label,Form="roundRect";
   internal int Rank,Index;
   internal double X,Y,W,H;
   internal readonly List<Vertex> In=new List<Vertex>();
  }
  static Canvas Flowchart(Args p,double width,double height){
   Require(p.ContainsKey("nodes")!=p.ContainsKey("mermaid"));
   var nodes=new List<Vertex>();
   var edges=new List<Tuple<Vertex,Vertex,string>>();
   bool across=false;
   void Edge(Vertex a,Vertex b,string label){
    Require(a!=b&&!b.In.Contains(a)&&edges.Count<30);b.In.Add(a);
    edges.Add(Tuple.Create(a,b,label));
   }
   Vertex Parse(string raw){
    // A finite grammar. No directives, HTML, network resources or evaluation.
    var m=Regex.Match(raw.Trim(),@"\A([a-zA-Z][a-zA-Z0-9_]{0,31})(?:\[([^\[\]<>{}]+)\]|\{([^\[\]<>{}]+)\}|\(([^()<>]+)\))?\z");
    Require(m.Success);
    string id=m.Groups[1].Value;
    var node=nodes.Find(n=>n.Id==id);
    if(node==null){node=new Vertex{Id=id};nodes.Add(node);}
    for(int i=2;i<=4;i++)if(m.Groups[i].Success){
     string form=i==3?"diamond":i==4?"flowChartTerminator":"roundRect";
     string label=Text(m.Groups[i].Value,36);
     Require(node.Label==null||node.Form==form&&node.Label==label);node.Label=label;node.Form=form;
    }
    return node;
   }
   if(p.ContainsKey("nodes")){
    foreach(var raw in (ArrayList)p["nodes"]){
     var current=new Vertex{Label=Text(raw,36)};if(nodes.Count>0)Edge(nodes.Last(),current,"");
     nodes.Add(current);
    }
   }else{
    string spec=(string)p["mermaid"];Require(spec.Length<=3000);
    var lines=Regex.Split(spec.Trim(),@"[;\r\n]+").Select(s=>s.Trim()).Where(s=>s.Length>0).ToArray();
    Require(lines.Length>1&&Regex.IsMatch(lines[0],@"^(flowchart|graph)\s+(TD|TB|LR)$"));across=lines[0].EndsWith("LR",StringComparison.Ordinal);
    foreach(string line in lines.Skip(1)){
     var chain=line.Split(new[]{"-->"},StringSplitOptions.None);Require(chain.Length>=2);
     var last=Parse(chain[0]);
     foreach(string token in chain.Skip(1)){
      string raw=token.Trim(),label="";
      if(raw.StartsWith("|",StringComparison.Ordinal)){
       int end=raw.IndexOf('|',1);Require(end>1);label=Text(raw.Substring(1,end-1),8);raw=raw.Substring(end+1);
      }
      var next=Parse(raw);Edge(last,next,label);last=next;
     }
    }
   }
   Require(nodes.Count>=2&&nodes.Count<=24);
   var left=nodes.ToList();
   while(left.Count>0){
    var next=left.FirstOrDefault(n=>!n.In.Any(left.Contains));Require(next!=null);
    next.Rank=next.In.Count==0?0:next.In.Max(v=>v.Rank)+1;left.Remove(next);
   }
   // Reject long edges through intervening boxes rather than drawing a
   // misleading path. Every accepted edge connects adjacent ranks.
   Require(edges.All(e=>e.Item2.Rank==e.Item1.Rank+1));
   var rows=nodes.GroupBy(v=>v.Rank).OrderBy(row=>row.Key).ToList();
   int breadth=rows.Max(g=>g.Count());Require(breadth<=4);
   double gap=edges.Any(e=>e.Item3!="")?34:22;
   double step=across?Math.Min(144,(width-gap*(rows.Count-1)-8)/rows.Count):Math.Min(296,(width-14*(breadth-1)-8)/breadth);
   Require(step>=58);
   double high=nodes.Any(v=>v.Form=="diamond")?58:38;
   var c=new Canvas{Width=across?8+step*rows.Count+gap*(rows.Count-1):8+step*breadth+14*(breadth-1),
    Height=across?8+high*breadth+20*(breadth-1):8+high*rows.Count+gap*(rows.Count-1)};
   Require(c.Height<=height);
   foreach(var row in rows){
    int j=0;
    foreach(var v in row){
     double lane=(breadth-row.Count())/2.0+j++;
     v.W=v.Form=="diamond"?Math.Min(step,150):step;v.H=v.Form=="diamond"?high:38;
     v.X=4+(across?v.Rank*(step+gap):lane*(step+14))+(step-v.W)/2;
     v.Y=4+(across?lane*(high+20):v.Rank*(high+gap))+(high-v.H)/2;
     bool decision=v.Form=="diamond",end=v.Form=="flowChartTerminator";
     v.Index=c.Add(v.Form,v.X,v.Y,v.W,v.H,v.Label??v.Id,decision?"FFF0D1":end?"D8F5EB":"EAF2FC",
      decision?"BE812B":end?"258075":"4779AD",1.15);
     if(p.ContainsKey("node_style"))c.Styles.Add(v.Index,Appearance((Args)p["node_style"]));
    }
   }
   foreach(var edge in edges){
    var a=edge.Item1;var b=edge.Item2;
    double x=a.X+a.W*(across?1:.5),y=a.Y+a.H*(across?.5:1);
    double dx=b.X+b.W*(across?0:.5)-x,dy=b.Y+b.H*(across?.5:0)-y;
    int line=c.Add("straightConnector1",x,y,dx,dy,stroke:"536C89",arrow:true,from:a.Index,to:b.Index,across:across);
    if(p.ContainsKey("edge_style"))c.Styles.Add(line,Appearance((Args)p["edge_style"]));
    if(edge.Item3.Length>0){
     double size=Math.Min(82,edge.Item3.Length*9+9);
     c.Add("text",Math.Max(0,Math.Min(c.Width-size,x+dx*.5-size/2)),y+dy*.5-8,size,16,edge.Item3,"FFFFFF","none",font:8);
    }
   }
   return c;
  }
 }
}
