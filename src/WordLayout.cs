using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.RegularExpressions;
using Args=System.Collections.Generic.Dictionary<string,object>;

namespace PagePilot {
 internal static partial class WordComposition {
  // Preserve Word's own units. A character is not a fixed number of points.
  // Convert only physical lengths, rounded to a Word twip.
  static (float value,string unit) Measure(string input){
   Require(!string.IsNullOrWhiteSpace(input)&&input.Length<=48);
   var m=Regex.Match(input.Trim().ToLowerInvariant(),
    @"^([+-]?(?:[0-9]{1,5}(?:\.[0-9]{1,6})?|\.[0-9]{1,6}))\s*(ch|chars?|字符|字|lines?|行|x|倍|pt|磅|mm|毫米|cm|厘米|in|英寸)?$");
   Require(m.Success);
   double number=double.Parse(m.Groups[1].Value,CultureInfo.InvariantCulture);
   switch(m.Groups[2].Value){
    case "ch":case "char":case "chars":case "字符":case "字":return ((float)Math.Round(number,2),"ch");
    case "line":case "lines":case "行":return ((float)Math.Round(number,2),"line");
    case "x":case "倍":return ((float)number,"x");
    case "cm":case "厘米":number*=72/2.54;break;
    case "mm":case "毫米":number*=72/25.4;break;
    case "in":case "英寸":number*=72;break;
    case "":Require(number==0);break;
   }
   return ((float)(Math.Round(number*20)/20),"pt");
  }
  static (float value,int rule) LineSpacing(string input){
   string s=input.Trim().ToLowerInvariant();
   switch(s){
    case "single":case "单倍":return (12,0);
    case "double":case "双倍":return (24,2);
   }
   var prefix=Regex.Match(s,@"^(exact|at_least|固定值|最小值)\s*");
   var m=Measure(s.Substring(prefix.Length));
   if(m.unit=="x"){
    Require(!prefix.Success&&m.value>=0.1f&&m.value<=100);
    // LinesToPoints uses a 12pt base. Word folds 1, 1.5 and 2 back to
    // its standard rules and represents all other multiples in 240ths.
    float pt=(float)(Math.Round(m.value*240.0)/20);
    return (pt,pt==12?0:pt==18?1:pt==24?2:5);
   }
   Require(m.unit=="pt"&&m.value>=0.7f&&m.value<=1584);
   string name=prefix.Groups[1].Value;
   return (m.value,name=="at_least"||name=="最小值"?3:4);
  }
  static Plan Layout(dynamic doc,Args a){
   int first=Int(a,"start"),last=Int(a,"end",first);
   Require(first>0&&last>=first&&last<=(int)doc.Paragraphs.Count&&last-first<500);
   dynamic range=doc.Range(doc.Paragraphs[first].Range.Start,doc.Paragraphs[last].Range.End);
   Require((int)range.Tables.Count==0&&range.ParentContentControl==null);
   var edits=new List<Action>();
   var checks=new List<Func<bool>>();
   void Set(Action write,Func<bool> verify){edits.Add(write);checks.Add(verify);}
   // Reading the live range again after all edits catches Word normalization
   // and conflicting settings, before producing a verified receipt.
   void Scalar(float value,Action<float> write,Func<float> read,float tolerance=.051f){
    Set(()=>write(value),()=>Math.Abs(read()-value)<tolerance);
   }
   void Toggle(string key,Action<int> write,Func<int> read,bool inverse=false){
    if(!a.ContainsKey(key))return;
    int n=Flag(a,key)!=inverse?-1:0;
    Set(()=>write(n),()=>read()==n);
   }
   foreach(string key in new[]{"ascii","east_asia"})if(a.ContainsKey(key)){
    string value=Str(a,key);Require(Plain(value)&&value.Length>0&&value.Length<=64);
    if(key=="ascii")Set(()=>range.Font.NameAscii=value,()=>(string)range.Font.NameAscii==value);
    else Set(()=>range.Font.NameFarEast=value,()=>(string)range.Font.NameFarEast==value);
   }
   if(a.TryGetValue("font_size_pt",out object size)){
    float n=Num(size,1,1638);Require(n*2==Math.Round(n*2));
    Scalar(n,v=>range.Font.Size=v,()=>(float)range.Font.Size);
   }
   if(a.ContainsKey("letter_spacing")){
    string tracking=Str(a,"letter_spacing").Trim().ToLowerInvariant();
    var m=Measure(tracking=="normal"||tracking=="正常"?"0pt":tracking);
    Require(m.unit=="pt");
    Scalar(Num(m.value,-100,100),v=>range.Font.Spacing=v,()=>(float)range.Font.Spacing);
   }
   // Word gives *Chars and *Lines priority even after a point value is set.
   // Clear the matching relative unit only when switching to a physical length.
   void Indent(string key,Action<float> chars,Func<float> getChars,Action<float> points,Func<float> getPoints){
    if(!a.ContainsKey(key))return;
    var m=Measure(Str(a,key));
    if(m.unit=="ch")Scalar(Num(m.value,-100,100),chars,getChars,.011f);
    else{
     Require(m.unit=="pt");
     Scalar(Num(m.value,-1584,1584),v=>{chars(0);points(v);},getPoints);
    }
   }
   Indent("left_indent",v=>range.ParagraphFormat.CharacterUnitLeftIndent=v,()=>(float)range.ParagraphFormat.CharacterUnitLeftIndent,
    v=>range.ParagraphFormat.LeftIndent=v,()=>(float)range.ParagraphFormat.LeftIndent);
   Indent("right_indent",v=>range.ParagraphFormat.CharacterUnitRightIndent=v,()=>(float)range.ParagraphFormat.CharacterUnitRightIndent,
    v=>range.ParagraphFormat.RightIndent=v,()=>(float)range.ParagraphFormat.RightIndent);
   if(a.TryGetValue("first_line_chars",out object firstChars)){
    Require(!a.ContainsKey("first_line"));
    Scalar(Num(firstChars,-100,100),v=>range.ParagraphFormat.CharacterUnitFirstLineIndent=v,()=>(float)range.ParagraphFormat.CharacterUnitFirstLineIndent,.011f);
   }
   Indent("first_line",v=>range.ParagraphFormat.CharacterUnitFirstLineIndent=v,()=>(float)range.ParagraphFormat.CharacterUnitFirstLineIndent,
    v=>range.ParagraphFormat.FirstLineIndent=v,()=>(float)range.ParagraphFormat.FirstLineIndent);
   void Gap(string key,Action<int> automatic,Func<int> isAuto,Action<float> lines,Func<float> getLines,Action<float> points,Func<float> getPoints){
    if(!a.ContainsKey(key))return;
    string input=Str(a,key);
    bool auto=input.Trim().ToLowerInvariant()=="auto"||input=="自动";
    Set(()=>automatic(auto?-1:0),()=>isAuto()==(auto?-1:0));
    if(auto)return;
    var m=Measure(input);
    if(m.unit=="line")Scalar(Num(m.value,0,100),lines,getLines,.011f);
    else{
     Require(m.unit=="pt");
     Scalar(Num(m.value,0,1584),v=>{lines(0);points(v);},getPoints);
    }
   }
   Gap("space_before",v=>range.ParagraphFormat.SpaceBeforeAuto=v,()=>(int)range.ParagraphFormat.SpaceBeforeAuto,
    v=>range.ParagraphFormat.LineUnitBefore=v,()=>(float)range.ParagraphFormat.LineUnitBefore,
    v=>range.ParagraphFormat.SpaceBefore=v,()=>(float)range.ParagraphFormat.SpaceBefore);
   Gap("space_after",v=>range.ParagraphFormat.SpaceAfterAuto=v,()=>(int)range.ParagraphFormat.SpaceAfterAuto,
    v=>range.ParagraphFormat.LineUnitAfter=v,()=>(float)range.ParagraphFormat.LineUnitAfter,
    v=>range.ParagraphFormat.SpaceAfter=v,()=>(float)range.ParagraphFormat.SpaceAfter);
   if(a.ContainsKey("line_spacing")){
    var m=LineSpacing(Str(a,"line_spacing"));
    Set(()=>{
     range.ParagraphFormat.LineSpacingRule=m.rule;
     if(m.rule>=3)range.ParagraphFormat.LineSpacing=m.value;
    },()=>(int)range.ParagraphFormat.LineSpacingRule==m.rule&&
     (m.rule<3||Math.Abs((float)range.ParagraphFormat.LineSpacing-m.value)<.051f));
   }
   if(a.ContainsKey("alignment")){
    int n=Choice(Str(a,"alignment"),"left","center","right","justify","distribute");
    Set(()=>range.ParagraphFormat.Alignment=n,()=>(int)range.ParagraphFormat.Alignment==n);
   }
   Toggle("snap_to_grid",v=>range.ParagraphFormat.DisableLineHeightGrid=v,()=>(int)range.ParagraphFormat.DisableLineHeightGrid,true);
   Toggle("keep_with_next",v=>range.ParagraphFormat.KeepWithNext=v,()=>(int)range.ParagraphFormat.KeepWithNext);
   Toggle("keep_together",v=>range.ParagraphFormat.KeepTogether=v,()=>(int)range.ParagraphFormat.KeepTogether);
   Toggle("page_break_before",v=>range.ParagraphFormat.PageBreakBefore=v,()=>(int)range.ParagraphFormat.PageBreakBefore);
   Toggle("widow_control",v=>range.ParagraphFormat.WidowControl=v,()=>(int)range.ParagraphFormat.WidowControl);
   if(a.ContainsKey("different_first_page")){
    Require((int)range.Sections.Count==1);
    Toggle("different_first_page",v=>range.Sections[1].PageSetup.DifferentFirstPageHeaderFooter=v,
     ()=>(int)range.Sections[1].PageSetup.DifferentFirstPageHeaderFooter);
   }
   Require(edits.Count>0);
   return new Plan{Count=last-first+1,Apply=()=>{
    foreach(var change in edits)change();
    Require(checks.TrueForAll(check=>check()));
   }};
  }
 }
}
