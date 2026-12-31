using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Args=System.Collections.Generic.Dictionary<string,object>;

namespace PagePilot {
 internal static partial class WordFigures {
  // Construct only drawing parts in memory. There is no raw XML, file,
  // relationship, action or script input. A point is 12700 EMUs.
  static readonly XNamespace W="http://schemas.openxmlformats.org/wordprocessingml/2006/main",
   WP="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
   A="http://schemas.openxmlformats.org/drawingml/2006/main",
   S="http://schemas.microsoft.com/office/word/2010/wordprocessingShape",
   C="http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas",
   Pkg="http://schemas.microsoft.com/office/2006/xmlPackage",
   Rel="http://schemas.openxmlformats.org/package/2006/relationships";
  static int Emu(double pt)=>(int)Math.Round(pt*12700);
  static XAttribute Attr(XName key,object val)=>new XAttribute(key,val);
  static XElement El(XName name,params object[] children)=>new XElement(name,children);
  static XElement Color(string hex){
   if(hex=="none")return El(A+"noFill");
   Require(Regex.IsMatch(hex,@"\A[0-9a-fA-F]{6}\z"));
   return El(A+"solidFill",El(A+"srgbClr",Attr("val",hex)));
  }
  static double Point(object n,double min,double max){
   Require(n is int||n is double||n is decimal||n is float);
   double value=Convert.ToDouble(n,CultureInfo.InvariantCulture);
   Require(value>=min&&value<=max);return value;
  }
  static string Paint(Args item,string key,string fallback)=>item.ContainsKey(key)?((string)item[key]).TrimStart('#'):fallback;
  sealed class Canvas {
   internal double Width,Height;
   internal readonly Dictionary<int,Action<dynamic>> Styles=new Dictionary<int,Action<dynamic>>();
   internal readonly List<XElement> Shapes=new List<XElement>();
   internal readonly List<Tuple<int,int,int>> Links=new List<Tuple<int,int,int>>();
   readonly int first=(Guid.NewGuid().GetHashCode()&0x3fffffff)+1;
   int Id(int index)=>first+index;
   internal int Add(string geom,double x,double y,double width,double height,string label="",string fill="none",string stroke="4877A1",
      double weight=1.2,string ink="16334B",double font=10.5,bool arrow=false,XElement path=null,int from=0,int to=0,bool across=false){
    int index=Shapes.Count+1;
    bool connector=from>0;
    var nv=connector?El(S+"cNvCnPr",
     El(A+"stCxn",Attr("id",Id(from)),Attr("idx",across?3:2)),El(A+"endCxn",Attr("id",Id(to)),Attr("idx",across?1:0))):
     El(S+"cNvSpPr",geom=="text"?Attr("txBox",1):null);
    if(connector)Links.Add(Tuple.Create(index,from,to));
    var transform=El(A+"xfrm",width<0?Attr("flipH",1):null,height<0?Attr("flipV",1):null,
     El(A+"off",Attr("x",Emu(Math.Min(x,x+width))),Attr("y",Emu(Math.Min(y,y+height)))),
     El(A+"ext",Attr("cx",Math.Abs(Emu(width))),Attr("cy",Math.Abs(Emu(height)))));
    XElement text=null;
    if(label.Length>0){
     Require(Regex.IsMatch(ink,@"\A[0-9a-fA-F]{6}\z"));
     var fmt=El(W+"rPr",El(W+"color",Attr(W+"val",ink)),El(W+"sz",Attr(W+"val",(int)Math.Round(font*2))));
     text=El(S+"txbx",El(W+"txbxContent",El(W+"p",
      El(W+"pPr",El(W+"spacing",Attr(W+"before",0),Attr(W+"after",0),Attr(W+"line",240),Attr(W+"lineRule","auto")),
       El(W+"jc",Attr(W+"val","center")),fmt),
      El(W+"r",fmt,El(W+"t",Attr(XNamespace.Xml+"space","preserve"),label)))));
    }
    Shapes.Add(El(S+"wsp",El(S+"cNvPr",Attr("id",Id(index)),Attr("name","PagePilot "+index)),nv,
     El(S+"spPr",transform,path??El(A+"prstGeom",Attr("prst",geom=="text"?"rect":geom),El(A+"avLst")),
      Color(fill),El(A+"ln",Attr("w",Emu(weight)),Color(stroke),arrow?El(A+"tailEnd",Attr("type","triangle")):null)),
     text,El(S+"bodyPr",Attr("anchor","ctr"),Attr("lIns",Emu(2)),Attr("rIns",Emu(2)),Attr("tIns",0),Attr("bIns",0),El(A+"noAutofit"))));
    return index;
   }
   internal string Markup(){
    var canvas=El(C+"wpc",El(C+"bg",El(A+"noFill")),El(C+"whole"),Shapes);
    var anchor=El(WP+"anchor",Attr("distT",0),Attr("distB",0),Attr("distL",0),Attr("distR",0),
     Attr("simplePos",0),Attr("relativeHeight",251659264),Attr("behindDoc",0),Attr("locked",0),Attr("layoutInCell",1),Attr("allowOverlap",0),
     El(WP+"simplePos",Attr("x",0),Attr("y",0)),El(WP+"positionH",Attr("relativeFrom","column"),El(WP+"align","center")),
     El(WP+"positionV",Attr("relativeFrom","paragraph"),El(WP+"posOffset",0)),
     El(WP+"extent",Attr("cx",Emu(Width)),Attr("cy",Emu(Height))),El(WP+"wrapTopAndBottom"),
     El(WP+"docPr",Attr("id",first),Attr("name","PagePilot "+first)),El(WP+"cNvGraphicFramePr"),
     El(A+"graphic",El(A+"graphicData",Attr("uri",C.NamespaceName),canvas)));
    var document=El(W+"document",Attr(XNamespace.Xmlns+"w",W),Attr(XNamespace.Xmlns+"wp",WP),
     Attr(XNamespace.Xmlns+"a",A),Attr(XNamespace.Xmlns+"wps",S),Attr(XNamespace.Xmlns+"wpc",C),
     El(W+"body",El(W+"p",El(W+"r",El(W+"drawing",anchor)))));
    var rels=El(Rel+"Relationships",El(Rel+"Relationship",Attr("Id","rId1"),
     Attr("Type","http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument"),Attr("Target","word/document.xml")));
    XElement Part(string name,string type,XElement body)=>El(Pkg+"part",Attr(Pkg+"name",name),Attr(Pkg+"contentType",type),El(Pkg+"xmlData",body));
    return El(Pkg+"package",Attr(XNamespace.Xmlns+"pkg",Pkg),Part("/_rels/.rels","application/vnd.openxmlformats-package.relationships+xml",rels),
     Part("/word/document.xml","application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml",document)).ToString(SaveOptions.DisableFormatting);
   }
  }
  static Action Drawing(dynamic doc,dynamic range,string kind,Args p){
   dynamic setup=range.Sections[1].PageSetup;
   double width=(float)setup.PageWidth-(float)setup.LeftMargin-(float)setup.RightMargin-8;
   double height=(float)setup.PageHeight-(float)setup.TopMargin-(float)setup.BottomMargin-32;
   if((int)setup.TextColumns.Count>1)width=Math.Min(width,(float)setup.TextColumns[1].Width-6);
   Require(width>=100&&height>=60);
   Canvas drawing=kind=="vector"?Vector(p,width,height):Flowchart(p,width,height);
   string markup=drawing.Markup();
   int pos=range.Start;
   // A floating Word drawing anchors to its own paragraph. Never replace
   // selected content or split an existing paragraph in the middle.
   Require((int)range.Paragraphs[1].Range.Start==pos);
   return ()=>{
    var prior=new HashSet<int>();
    for(int i=1;i<=(int)doc.Shapes.Count;i++)prior.Add((int)doc.Shapes[i].ID);
    string before=doc.Content.Text;
    range.InsertXML(markup);
    Require((int)doc.Shapes.Count==prior.Count+1);
    string after=doc.Content.Text;
    if(after!=before){
     // Range offsets also count hidden fields, which .Text can omit.
     int prefix=0;
     while(prefix<Math.Min(after.Length,before.Length)&&before[prefix]==after[prefix])prefix++;
     if(!(after.Length==before.Length+1&&after[prefix]=='\r'&&after.Remove(prefix,1)==before))
      throw new InvalidOperationException("画布插入影响正文 ("+pos+"/"+prefix+"/"+before.Length+"/"+after.Length+")");
    }
    dynamic group=null;
    for(int i=1;i<=(int)doc.Shapes.Count;i++){
     dynamic item=doc.Shapes[i];if(!prior.Contains((int)item.ID)){group=item;break;}
    }
    Require(group!=null&&(int)group.Type==20&&(int)group.CanvasItems.Count==drawing.Shapes.Count);
    foreach(var style in drawing.Styles)style.Value(group.CanvasItems[style.Key]);
    foreach(var link in drawing.Links){
     dynamic f=group.CanvasItems[link.Item1].ConnectorFormat;
     Require((int)f.BeginConnected!=0&&(int)f.EndConnected!=0&&
      (int)f.BeginConnectedShape.ID==(int)group.CanvasItems[link.Item2].ID&&
      (int)f.EndConnectedShape.ID==(int)group.CanvasItems[link.Item3].ID);
    }
   };
  }
  internal static void DescribeDrawing(dynamic canvas,Args values){
   var list=new List<object>();
   int count=canvas.CanvasItems.Count;
   for(int i=1;i<=Math.Min(count,96);i++){
    dynamic item=canvas.CanvasItems[i];
    var data=new Args{{"index",i},{"id",(int)item.ID},{"type",(int)item.Type}};
    try{
     if((int)item.Connector!=0){
      dynamic link=item.ConnectorFormat;
      if((int)link.BeginConnected!=0)data["from"]=(int)link.BeginConnectedShape.ID;
      if((int)link.EndConnected!=0)data["to"]=(int)link.EndConnectedShape.ID;
     }else if((int)item.TextFrame.HasText!=0){
      string text=(string)item.TextFrame.TextRange.Text;data["text"]=text.Substring(0,Math.Min(256,text.Length));
     }
    }catch(System.Runtime.InteropServices.COMException){data["unavailable"]=true;}
    list.Add(data);
   }
   values["canvas"]=list;values["itemCount"]=count;
  }
 }
}
