using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Text.RegularExpressions;
using Args=System.Collections.Generic.Dictionary<string,object>;
namespace PagePilot {
 internal static partial class WordFigures {
  internal sealed class StyleException:Exception {
   internal readonly string Key;
   internal StyleException(string key):base("当前对象不支持此图形属性"){
    Key=Regex.IsMatch(key,@"\A[a-z][a-z_]{0,31}\z")?key:"style";
   }
  }
  internal static object DrawingSchema(int major,int mode)=>new{
   native=major>=14&&mode>=12,
   insertion="Body start=end. Flowchart and vector create a dedicated canvas paragraph at a paragraph start.",
   flowchart="nodes=[text,...] or mermaid='flowchart TD; A(Start) --> B{Ready}; B -->|Yes| C[Ship]; B -->|No| D[Review]; C --> E(End); D --> E'. TD/TB/LR, adjacent levels only, no cycles, up to 4 nodes per level. Optional node_style,edge_style.",
   smartart=new{layouts=Layouts.Keys,nodes="2..12 strings. For hierarchy and organization: up to 24 nodes in preorder, one root, entries {text,level:1..5}. Inspect kind=smartart. smartart_text parameters={index,old,text}."},
   vector=new{units="points within canvas, top left origin",presets=Presets,
    syntax="width,height,items=[{type,x,y,width,height,text?,style?}]. For line/arrow use x,y,x2,y2. For path/polyline use points=[[x,y],[x,y],...] with optional closed. A 6-number path step is a cubic Bezier (two control points and endpoint)."},
   edit="kind=shape, scope.style_index=0 for shape or 1-based canvas child. vector_style parameters={index?,style}. align/distribute/group take indices within canvas or handles of ADDITIONAL floating shapes. ungroup takes index for a group within a canvas. Refresh handles after edits.",
   align="left center right top middle bottom",distribute="horizontal vertical; >=3 shapes with enough space",
   style=new{
    colors="RRGGBB, fill/stroke also support none. All opacity values 0..1.",
    fill="fill, opacity. Or fill={kind:linear|radial,angle?:degrees for linear,stops:[{at:0,color,opacity?},...,{at:1,color,opacity?}]}",
    line="stroke stroke_opacity weight dash(solid squareDot dot dash dashDot dashDotDot longDash longDashDot) compound(single double thickThin thinThick triple) head tail(none triangle open stealth diamond oval) head_length tail_length(short medium long) head_width tail_width(narrow medium wide)",
    text="font east_asia size color bold italic underline strike letter_spacing align(left center right justify) valign(top middle bottom) wrap margin_left margin_right margin_top margin_bottom",
    effects="rotation shadow shadow_color shadow_opacity shadow_x shadow_y shadow_blur glow glow_color glow_opacity soft_edge"
   }};
  internal static void DescribeStyle(dynamic obj,int index,Args result){
   dynamic shape=index==0?obj:Child(obj,index);
   var values=new Args();var missing=new List<string>();
   const string fields="Fill.Visible Fill.Type Fill.ForeColor.RGB Fill.Transparency Line.Visible Line.ForeColor.RGB Line.Style Line.Weight Line.Transparency Line.DashStyle Line.BeginArrowheadStyle Line.EndArrowheadStyle Line.BeginArrowheadLength Line.EndArrowheadLength Line.BeginArrowheadWidth Line.EndArrowheadWidth Rotation Shadow.Visible Shadow.ForeColor.RGB Shadow.OffsetX Shadow.OffsetY Shadow.Transparency Shadow.Blur Glow.Radius Glow.Color.RGB Glow.Transparency SoftEdge.Radius TextFrame.MarginLeft TextFrame.MarginRight TextFrame.MarginTop TextFrame.MarginBottom TextFrame.WordWrap TextFrame.VerticalAnchor TextFrame.TextRange.Font.NameAscii TextFrame.TextRange.Font.NameFarEast TextFrame.TextRange.Font.Size TextFrame.TextRange.Font.Color TextFrame.TextRange.Font.Bold TextFrame.TextRange.Font.Italic TextFrame.TextRange.Font.StrikeThrough TextFrame.TextRange.Font.Underline TextFrame.TextRange.Font.Spacing TextFrame.TextRange.ParagraphFormat.Alignment";
   foreach(string key in fields.Split(' ')){
    try{object value=ObjectTools.Get((object)shape,key);if(value is IConvertible)values[key]=value;}
    catch{missing.Add(key);}
   }
   if(values.TryGetValue("Fill.Type",out var type)&&Convert.ToInt32(type)==3){
    try{
     dynamic points=shape.Fill.GradientStops;
     var stops=new List<object>();
     int total=points.Count;
     for(int i=1;i<=Math.Min(64,total);i++){
      dynamic stop=points.Item(i);
      int rgb=stop.Color.RGB;
      stops.Add(new{at=(float)stop.Position,color=string.Format("{0:X2}{1:X2}{2:X2}",rgb&255,(rgb>>8)&255,(rgb>>16)&255),opacity=1-(float)stop.Transparency});
     }
     values["Fill.GradientStops"]=stops;
     values["Fill.GradientAngle"]=(float)shape.Fill.GradientAngle;
    }catch{missing.Add("Fill.Gradient");}
   }
   result["appearance"]=new{index,values,unavailable=missing};
  }
  static int RGB(object value){
   string hex=((string)value).TrimStart('#');
   Require(Regex.IsMatch(hex,@"\A[0-9A-Fa-f]{6}\z"));
   return int.Parse(hex.Substring(4,2)+hex.Substring(2,2)+hex.Substring(0,2),NumberStyles.HexNumber);
  }
  static int Pick(object raw,string options,int start=0){
   int n=Array.IndexOf(options.Split(' '),(string)raw);Require(n>=0);return start+n;
  }
  static Action<dynamic> Gradient(Args g){
   Require(g.Keys.All(k=>new[]{"kind","angle","stops"}.Contains(k)));
   int kind=g.ContainsKey("kind")?Pick(g["kind"],"linear radial"):0;
   float angle=g.ContainsKey("angle")?(float)Point(g["angle"],0,359.99):0;
   Require(kind==0||!g.ContainsKey("angle"));
   var stops=((ArrayList)g["stops"]).Cast<Args>().Select(s=>{
    Require(s.Keys.All(k=>k=="at"||k=="color"||k=="opacity"));
    return new{at=(float)Point(s["at"],0,1),color=RGB(s["color"]),opacity=s.ContainsKey("opacity")?(float)Point(s["opacity"],0,1):1};
   }).ToArray();
   Require(stops.Length>=2&&stops.Length<=10&&stops.First().at==0&&stops.Last().at==1);
   for(int i=1;i<stops.Length;i++)Require(stops[i].at-stops[i-1].at>=.001);
   return shape=>{
    dynamic f=shape.Fill;f.Visible=-1;f.ForeColor.RGB=stops[0].color;f.BackColor.RGB=stops.Last().color;
    f.TwoColorGradient(kind==0?1:7,1);
    if(kind==0)f.GradientAngle=angle;
    dynamic points=f.GradientStops;
    int initial=points.Count;Require(initial>=2&&initial<=32);
    for(int k=initial-1;k>1;k--)points.Delete(k);
    points.Item(1).Color.RGB=stops[0].color;points.Item(1).Transparency=1-stops[0].opacity;
    points.Item(2).Color.RGB=stops.Last().color;points.Item(2).Transparency=1-stops.Last().opacity;
    foreach(var stop in stops.Skip(1).Take(stops.Length-2))points.Insert(stop.color,stop.at,1-stop.opacity);
    Require((int)points.Count==stops.Length);
   };
  }
  // Map only allowlisted names to Office properties. Validate the complete
  // batch before acquiring an undo record, including gradient stops.
  internal static Action<dynamic> Appearance(Args style){
   Require(style.Count>0);
   var edits=new List<Action<dynamic>>();
   var keys=new List<string>();
   if(style.TryGetValue("fill",out object fill)){
    keys.Add("fill");
    if(fill is Args gradient){Require(!style.ContainsKey("opacity"));edits.Add(Gradient(gradient));}
    else if(Equals(fill,"none"))edits.Add(s=>s.Fill.Visible=0);
    else{int rgb=RGB(fill);edits.Add(s=>{s.Fill.Visible=-1;s.Fill.Solid();s.Fill.ForeColor.RGB=rgb;});}
   }
   if(style.TryGetValue("stroke",out object stroke)){
    keys.Add("stroke");
    if(Equals(stroke,"none"))edits.Add(s=>s.Line.Visible=0);
    else{int rgb=RGB(stroke);edits.Add(s=>{s.Line.Visible=-1;s.Line.ForeColor.RGB=rgb;});}
   }
   foreach(var f in style){
    object v=f.Value;
    void Set(string path,object value){keys.Add(f.Key);edits.Add(s=>ObjectTools.Set((object)s,path,value));}
    float N(double min,double max)=>(float)Point(v,min,max);
    switch(f.Key){
     case "fill":case "stroke":break;
     case "opacity":Set("Fill.Transparency",1-N(0,1));break;
     case "stroke_opacity":Set("Line.Transparency",1-N(0,1));break;
     case "weight":Set("Line.Weight",N(.1,50));break;
     case "dash":Set("Line.DashStyle",Pick(v,"solid squareDot dot dash dashDot dashDotDot longDash longDashDot",1));break;
     case "compound":Set("Line.Style",Pick(v,"single double thickThin thinThick triple",1));break;
     case "head":case "tail":Set("Line."+(f.Key=="head"?"Begin":"End")+"ArrowheadStyle",Pick(v,"none triangle open stealth diamond oval",1));break;
     case "head_length":case "tail_length":Set("Line."+(f.Key=="head_length"?"Begin":"End")+"ArrowheadLength",Pick(v,"short medium long",1));break;
     case "head_width":case "tail_width":Set("Line."+(f.Key=="head_width"?"Begin":"End")+"ArrowheadWidth",Pick(v,"narrow medium wide",1));break;
     case "font":Set("TextFrame.TextRange.Font.NameAscii",Text(v,64));break;
     case "east_asia":Set("TextFrame.TextRange.Font.NameFarEast",Text(v,64));break;
     case "size":Set("TextFrame.TextRange.Font.Size",N(4,200));break;
     case "color":Set("TextFrame.TextRange.Font.Color",RGB(v));break;
     case "bold":Set("TextFrame.TextRange.Font.Bold",(bool)v?-1:0);break;
     case "italic":Set("TextFrame.TextRange.Font.Italic",(bool)v?-1:0);break;
     case "underline":Set("TextFrame.TextRange.Font.Underline",(bool)v?1:0);break;
     case "strike":Set("TextFrame.TextRange.Font.StrikeThrough",(bool)v?-1:0);break;
     case "letter_spacing":Set("TextFrame.TextRange.Font.Spacing",N(-3,24));break;
     case "align":Set("TextFrame.TextRange.ParagraphFormat.Alignment",Pick(v,"left center right justify"));break;
     case "valign":Set("TextFrame.VerticalAnchor",new[]{1,3,4}[Pick(v,"top middle bottom")]);break;
     case "wrap":Set("TextFrame.WordWrap",(bool)v?-1:0);break;
     case "margin_left":Set("TextFrame.MarginLeft",N(0,100));break;
     case "margin_right":Set("TextFrame.MarginRight",N(0,100));break;
     case "margin_top":Set("TextFrame.MarginTop",N(0,100));break;
     case "margin_bottom":Set("TextFrame.MarginBottom",N(0,100));break;
     case "rotation":Set("Rotation",N(-360,360));break;
     case "shadow":Set("Shadow.Visible",(bool)v?-1:0);break;
     case "shadow_color":Set("Shadow.ForeColor.RGB",RGB(v));break;
     case "shadow_opacity":Set("Shadow.Transparency",1-N(0,1));break;
     case "shadow_x":Set("Shadow.OffsetX",N(-100,100));break;
     case "shadow_y":Set("Shadow.OffsetY",N(-100,100));break;
     case "shadow_blur":Set("Shadow.Blur",N(0,100));break;
     case "glow":Set("Glow.Radius",N(0,100));break;
     case "glow_color":Set("Glow.Color.RGB",RGB(v));break;
     case "glow_opacity":Set("Glow.Transparency",1-N(0,1));break;
     case "soft_edge":Set("SoftEdge.Radius",N(0,100));break;
     default:throw new StyleException(f.Key);
    }
   }
   return shape=>{
    for(int i=0;i<edits.Count;i++){
     try{edits[i](shape);}catch(Exception){throw new StyleException(keys[i]);}
    }
   };
  }
 }
}
