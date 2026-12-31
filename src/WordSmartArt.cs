using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;
using Args=System.Collections.Generic.Dictionary<string,object>;

namespace PagePilot {
 internal static partial class WordFigures {
  static readonly Dictionary<string,string> Layouts=new Dictionary<string,string>(StringComparer.OrdinalIgnoreCase){
   {"process","process1"},{"vertical","process2"},{"cycle","cycle2"},{"list","default"},
   {"hierarchy","hierarchy1"},{"organization","orgChart1"},{"pyramid","pyramid1"}
  };
  static Action SmartArt(dynamic doc,dynamic range,Args p){
   string layout=p.ContainsKey("layout")?(string)p["layout"]:"process";
   string id="urn:microsoft.com/office/officeart/2005/8/layout/"+Layouts[layout];
   bool tree=layout.Equals("hierarchy",StringComparison.OrdinalIgnoreCase)||layout.Equals("organization",StringComparison.OrdinalIgnoreCase);
   var nodes=(ArrayList)p["nodes"];Require(nodes.Count>=2&&nodes.Count<=(tree?24:12));
   var labels=new List<string>();var levels=new List<int>();
   foreach(var item in nodes){
    var node=item as Args;
    string label=Text(node==null?item:node["text"],60);
    int level=node!=null&&node.ContainsKey("level")?(int)node["level"]:1;
    if(!tree)Require(level==1);
    else if(labels.Count==0)Require(level==1);
    else Require(level>=2&&level<=Math.Min(5,levels.Last()+1));
    labels.Add(label);levels.Add(level);
   }
   // Localized names and installation-specific positions are not stable.
   // Resolve built-in layouts by URN, never a caller-supplied external path.
   dynamic layouts=doc.Application.SmartArtLayouts,chosen=null;
   int count=layouts.Count;
   for(int i=1;i<=count;i++){
    dynamic candidate=layouts.Item(i);
    if(string.Equals((string)candidate.Id,id,StringComparison.OrdinalIgnoreCase)){chosen=candidate;break;}
   }
   if(chosen==null)throw new NotSupportedException("本机缺少该 SmartArt 布局。");
   return ()=>{
    dynamic inline=doc.InlineShapes.AddSmartArt(chosen,range);
    Require((int)inline.HasSmartArt!=0);
    dynamic art=inline.SmartArt;
    Require(string.Equals((string)art.Layout.Id,id,StringComparison.OrdinalIgnoreCase));
    int initial=art.AllNodes.Count;Require(initial>=1&&initial<100);
    for(int j=initial;j>=2;j--)art.AllNodes.Item(j).Delete();
    Require((int)art.AllNodes.Count==1);
    var stack=new object[6];
    var created=new List<object>();
    for(int i=0;i<labels.Count;i++){
     int level=levels[i];
     // msoSmartArtNodeBelow = 5, msoSmartArtNodeAfter = 2.
     dynamic node=i==0?art.Nodes.Item(1):level>levels[i-1]?
      ((dynamic)stack[level-1]).AddNode(5):((dynamic)stack[level]).AddNode(2);
     node.TextFrame2.TextRange.Text=labels[i];
     stack[level]=node;created.Add(node);
    }
    Require((int)art.AllNodes.Count==labels.Count);
    for(int j=0;j<labels.Count;j++){
     dynamic node=created[j];
     Require((int)node.Level==levels[j]&&(string)node.TextFrame2.TextRange.Text==labels[j]);
    }
   };
  }
  internal static void DescribeArt(dynamic art,Args values){
   int count=art.AllNodes.Count;
   values["layout"]=(string)art.Layout.Id;values["nodeCount"]=count;
   var nodes=new List<object>();
   for(int i=1;i<=Math.Min(64,count);i++){
    dynamic n=art.AllNodes.Item(i);
    string label=n.TextFrame2.TextRange.Text??"";
    nodes.Add(new{index=i,level=(int)n.Level,text=label.Length>256?label.Substring(0,256):label,truncated=label.Length>256});
   }
   values["nodes"]=nodes;values["truncated"]=nodes.Count!=count;
  }
  internal static Action EditNode(dynamic art,Args p){
   int i=(int)p["index"];
   Require(i>0&&i<=Math.Min(64,(int)art.AllNodes.Count));
   string label=Text(p["text"],256);
   dynamic node=art.AllNodes.Item(i);
   Require(p.ContainsKey("old")&&(string)p["old"]==(string)node.TextFrame2.TextRange.Text);
   int level=node.Level,count=art.AllNodes.Count;
   return ()=>{
    node.TextFrame2.TextRange.Text=label;
    Require((string)node.TextFrame2.TextRange.Text==label&&(int)node.Level==level&&(int)art.AllNodes.Count==count);
   };
  }
 }
}
