using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text.RegularExpressions;
using Args=System.Collections.Generic.Dictionary<string,object>;

namespace PagePilot {
 internal static partial class WordComposition {
  // Run the complete formatting request in the same approved undo group.
  // In particular, resolve Heading N by built-in ID, never by English name.
  static Plan FormatText(dynamic doc,Args a){
   int start,end;
   string label;
   if(a.ContainsKey("start_paragraph")){
    int first=Int(a,"start_paragraph"),last=Int(a,"end_paragraph",first);
    Require(!a.ContainsKey("start")&&!a.ContainsKey("end")&&first>0&&last>=first&&last<=(int)doc.Paragraphs.Count);
    start=doc.Paragraphs[first].Range.Start;end=doc.Paragraphs[last].Range.End;
    label="para "+first+"-"+last;
   }else{
    start=Int(a,"start",-1);end=Int(a,"end",-1);
    Require(!a.ContainsKey("end_paragraph")&&start>=0&&end>start&&end<=(int)doc.Content.End);
    label=start+"-"+end;
   }
   dynamic range=doc.Range(start,end);
   Require((int)range.Start==start&&(int)range.End==end);
   var changes=new List<Action>();
   var checks=new List<Func<bool>>();
   void Edit(Action apply,Func<bool> verify){changes.Add(apply);checks.Add(verify);}
   var meta=new Args{{"range",label},{"document",(string)doc.Name},{"tracked",Flag(a,"track_changes")||(bool)doc.TrackRevisions}};
   if(a.ContainsKey("style_name")){
    string name=Str(a,"style_name");
    Require(!string.IsNullOrWhiteSpace(name)&&Plain(name)&&name.Length<=253);
    object resolved=ParagraphStyle(doc,name);
    bool paragraph=resolved is int||(int)((dynamic)resolved).Type==1;
    bool heading=resolved is int id?id<=-2&&id>=-10:paragraph&&(int)((dynamic)resolved).ParagraphFormat.OutlineLevel<10;
    if(heading&&(int)range.Tables.Count>0)throw new NotSupportedException();
    int count=range.Paragraphs.Count;
    Require(count>0&&count<=10000);
    bool keep=Flag(a,"preserve_direct_formatting");
    string local=null;
    Edit(()=>{
     dynamic style=resolved is int builtIn?doc.Styles[builtIn]:resolved;
     local=style.NameLocal;
     meta["style_name"]=local;
     if(!paragraph){range.Style=style;return;}
     for(int i=1;i<=count;i++){
      dynamic p=range.Paragraphs[i];
      dynamic font=keep?p.Range.Font.Duplicate:null,format=keep?p.Format.Duplicate:null;
      p.Style=style;
      if(keep){
       p.Range.Font=font;
       p.Format.Alignment=format.Alignment;p.Format.SpaceBefore=format.SpaceBefore;p.Format.SpaceAfter=format.SpaceAfter;
       p.Format.LineSpacingRule=format.LineSpacingRule;
       if((int)format.LineSpacingRule>=3)p.Format.LineSpacing=format.LineSpacing;
      }
     }
    },()=>{
     if(!paragraph)return (string)range.Style.NameLocal==local;
     if((int)range.Paragraphs.Count!=count)return false;
     for(int i=1;i<=count;i++)
      if((string)range.Paragraphs[i].Style.NameLocal!=local)return false;
     return true;
    });
   }
   void Switch(string key,Action<int> write,Func<int> read,int yes=-1){
    if(!a.ContainsKey(key))return;
    int n=Flag(a,key)?yes:0;
    Edit(()=>write(n),()=>read()==n);
   }
   Switch("bold",x=>range.Font.Bold=x,()=>(int)range.Font.Bold);
   Switch("italic",x=>range.Font.Italic=x,()=>(int)range.Font.Italic);
   Switch("underline",x=>range.Font.Underline=x,()=>(int)range.Font.Underline,1);
   Switch("strikethrough",x=>range.Font.StrikeThrough=x,()=>(int)range.Font.StrikeThrough);
   Switch("page_break_before",x=>range.ParagraphFormat.PageBreakBefore=x,()=>(int)range.ParagraphFormat.PageBreakBefore);
   if(a.ContainsKey("font_name")){
    string font=Str(a,"font_name");Require(Plain(font)&&font.Length>0&&font.Length<=64);
    Edit(()=>range.Font.Name=font,()=>string.Equals((string)range.Font.Name,font,StringComparison.OrdinalIgnoreCase));
   }
   if(a.TryGetValue("font_size",out object size)){
    float n=Num(size,1,1638);Require(n*2==Math.Round(n*2));
    Edit(()=>range.Font.Size=n,()=>Math.Abs((float)range.Font.Size-n)<.01f);
   }
   if(a.ContainsKey("font_color")){
    string color=Str(a,"font_color");
    Require(Regex.IsMatch(color,@"\A#?[A-Fa-f0-9]{6}\z"));color=color.TrimStart('#');
    int n=int.Parse(color.Substring(4,2)+color.Substring(2,2)+color.Substring(0,2),NumberStyles.HexNumber);
    Edit(()=>range.Font.Color=n,()=>(int)range.Font.Color==n);
   }
   if(a.ContainsKey("highlight_color")){
    int n=Int(a,"highlight_color");Require(n>=0&&n<=16);
    Edit(()=>range.HighlightColorIndex=n,()=>(int)range.HighlightColorIndex==n);
   }
   if(a.ContainsKey("paragraph_alignment")){
    int n=Choice(Str(a,"paragraph_alignment"),"left","center","right","justify");
    Edit(()=>range.ParagraphFormat.Alignment=n,()=>(int)range.ParagraphFormat.Alignment==n);
   }
   Require(changes.Count>0);
   return new Plan{Metadata=meta,Apply=()=>{
    foreach(var change in changes)change();
    foreach(var check in checks)Require(check());
   }};
  }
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
