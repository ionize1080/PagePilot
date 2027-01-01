using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Args=System.Collections.Generic.Dictionary<string,object>;
namespace PagePilot {
 // Pure construction first. Run and verify on the bound Word STA in one undo record.
 internal static partial class WordComposition {
  static string Str(Args a,string k,string d="")=>a.TryGetValue(k,out var o)?(string)o:d;
  static int Int(Args a,string k,int d=0)=>a.TryGetValue(k,out var o)?(int)o:d;
  static bool Flag(Args a,string k)=>a.TryGetValue(k,out var o)&&(bool)o;
  static void Require(bool value){if(!value)throw new ArgumentException("Invalid Word composition argument");}
  static bool Plain(string s)=>s!=null&&!s.Any(c=>char.IsControl(c)&&c!='\t');
  static float Num(object x,float min,float max){
   Require(x is int||x is decimal||x is double||x is float);
   float f=Convert.ToSingle(x,CultureInfo.InvariantCulture);Require(f>=min&&f<=max);return f;
  }
  static int Choice(string s,params string[] options){
   int i=Array.IndexOf(options,s.ToLowerInvariant());Require(i>=0);return i;
  }
  sealed class Plan {
   internal Action Apply;
   internal int Count=1;
   internal Args Metadata=new Args();
  }
  sealed class Record {
   internal Args Result;
   internal string Id,Name;
   internal System.Threading.Tasks.Task<string> Pending;
   internal string Hash=>Pending.Status==System.Threading.Tasks.TaskStatus.RanToCompletion?Pending.Result:null;
   internal WeakReference Doc;
  }
  [ThreadStatic] static Record last;
  internal static object Receipt(Connect host,dynamic doc,Args a){
   var item=last;
   if(item!=null&&item.Id==Str(a,"request")&&item.Name==Str(a,"tool")&&Equals(item.Doc.Target,(object)doc)
     &&host.MatchesWindow((Args)a["snapshot"])&&item.Hash==(string)ObjectTools.Hash(doc))return item.Result;
   return new{status="recovery_required"};
  }
  static object Refuse(string code)=>new{status="not_applied",code};
  internal static object Execute(Connect host,dynamic doc,Args a,bool preview){
   string tool=Str(a,"tool"),request=Str(a,"request");
   if(!Equals(Str(a,"document"),(string)doc.FullName))return Refuse("CHANGED");
   if((int)doc.ProtectionType!=-1||(bool)doc.ReadOnly)return Refuse("PROTECTED");
   Plan plan;
   try{
    switch(tool){
     case "word_live_insert_paragraphs":plan=Insert(doc,a);break;
     case "word_live_format_text":plan=FormatText(doc,a);break;
     case "word_live_add_table":plan=AddTable(doc,a);break;
     case "word_live_format_table":case "pagepilot_table_layout":plan=Format(doc,a);break;
     case "pagepilot_text_layout":plan=Layout(doc,a);break;
     case "pagepilot_export_pdf":plan=Export(doc,a);break;
     default:return Refuse("UNSUPPORTED");
    }
   }catch(Exception e){
    var cause=e.GetBaseException();
    Connect.Log("composition.preflight "+tool+" "+cause.GetType().Name+" hr="+cause.HResult.ToString("X8"));
    return Refuse(e is NotSupportedException?"UNSUPPORTED":"INVALID");
   }
   if(preview)return new{status="ready"};
   if(!Guid.TryParseExact(request,"N",out Guid _)||!a.TryGetValue("snapshot",out object data)||
     !(data is Args snap)||!host.MatchesApproval(snap)||!snap.TryGetValue("hash",out object raw)||!(raw is string hash))return Refuse("CHANGED");
   // Mutate validates a fresh snapshot for writes. Exports and duplicate
   // request receipts bypass Mutate and need their own comparison.
   if(last!=null&&last.Id==request)return hash==last.Hash?Receipt(host,doc,a):Refuse("CHANGED");
   bool prev=(bool)doc.TrackRevisions,track=Flag(a,"track_changes");
   Action write=()=>{
    try{if(track&&!prev)doc.TrackRevisions=true;plan.Apply();}
    finally{if(track&&!prev)doc.TrackRevisions=false;}
   };
   object result;
   if(tool=="pagepilot_export_pdf"){
    if(hash!=ObjectTools.Hash((object)doc))return Refuse("CHANGED");
    try{plan.Apply();result=new{status="completed",operation=tool,count=1};}
    catch(Exception){return Refuse("INVALID");}
   }else result=ObjectTools.Mutate((object)doc,tool,write,hash,plan.Count);
   var fields=result.GetType().GetProperties().ToDictionary(p=>p.Name,p=>p.GetValue(result));
   if(Equals(fields["status"],"completed")){
    fields["success"]=true;fields["verified"]=true;
    foreach(var e in plan.Metadata)fields[e.Key]=e.Value;
    try{fields["revision"]=host.TextRevision((object)doc,(int)doc.Paragraphs.Count);}
    catch(Exception){Connect.Log("composition.revision.unavailable "+tool);}
   }
   last=null;
   try{
    var pending=host.Serving?WordSnapshot.Post((object)doc,ObjectTools.FlatOpc((object)doc)):System.Threading.Tasks.Task.FromResult(ObjectTools.Hash((object)doc));
    last=new Record{Id=request,Name=tool,Doc=new WeakReference((object)doc),Pending=pending,Result=fields};
    if(Equals(fields["status"],"completed"))host.Observed(pending);
   }
   catch(Exception){Connect.Log("composition.receipt.unavailable "+tool);}
   return fields;
  }
  static object ParagraphStyle(dynamic doc,string name){
   // Word's built-in names are localized. Resolve identifiers without
   // materializing latent styles in the document during preview.
   string lower=name.Trim().ToLowerInvariant();
   if(lower==""||lower=="normal"||lower=="正文")return -1;
   if(lower=="title"||lower=="标题")return -63;
   if(lower=="subtitle"||lower=="副标题")return -75;
   if(lower=="caption"||lower=="题注")return -35;
   var heading=Regex.Match(lower,@"\A(?:heading|标题)\s*([1-9])\z");
   if(heading.Success)return -1-int.Parse(heading.Groups[1].Value,CultureInfo.InvariantCulture);
   return doc.Styles[name];
  }
  static Plan Insert(dynamic doc,Args a){
   var items=(ArrayList)a["paragraphs"];
   Require(items.Count>=1&&items.Count<=256);
   var texts=items.Cast<string>().ToArray();
   Require(texts.All(Plain)&&texts.Sum(v=>v.Length)<=100000);
   int total=doc.Paragraphs.Count;
   bool append=Str(a,"position","after")=="end";
   int n=0;
   if(append){
    Require(!a.ContainsKey("target_text")&&!a.ContainsKey("target_paragraph_index"));n=total;
   }else if(a.ContainsKey("target_text")){
    Require(!a.ContainsKey("target_paragraph_index"));
    string key=Str(a,"target_text");Require(!string.IsNullOrWhiteSpace(key));
    for(int j=1;j<=total;j++)if(((string)doc.Paragraphs[j].Range.Text).Contains(key)){n=j;break;}
   }else{Require(a.ContainsKey("target_paragraph_index"));n=checked(Int(a,"target_paragraph_index")+1);}
   Require(n>=1&&n<=total);
   dynamic anchor=doc.Paragraphs[n].Range;
   // Range.Information(wdWithInTable) forces layout and adds shapeDefaults
   // to a new document during approval. Tables.Count avoids that side effect.
   if((int)anchor.Tables.Count!=0||anchor.ParentContentControl!=null)throw new NotSupportedException();
   bool after=append||Choice(Str(a,"position","after"),"before","after")==1;
   bool empty=total==1&&(string)anchor.Text=="\r";
   int start=empty?0:after?Math.Min((int)anchor.End,(int)doc.Content.End-1):(int)anchor.Start;
   // At the first character AFTER a table, Word counts the preceding
   // table in a collapsed Range. Compare its actual half-open interval.
   bool follows=OutsideTables(doc,start);
   if(follows&&after&&n==total&&(string)anchor.Text=="\r")empty=true;
   int first=empty?n:n+(after?1:0);
   string block=string.Join("\r",texts);
   if(!empty)block=after&&n==total?"\r"+block:block+"\r";
   object resolved=ParagraphStyle(doc,Str(a,"style"));
   return new Plan{Count=texts.Length,Metadata=new Args{{"paragraphs_inserted",texts.Length},{"first_paragraph",first}},Apply=()=>{
    doc.Range(start,start).Text=block;
    object style=resolved is int id?doc.Styles[id]:resolved;
    for(int i=0;i<texts.Length;i++){
     dynamic p=doc.Paragraphs[first+i];p.Style=style;
     if((int)p.Range.ListFormat.ListType==2)p.Range.ListFormat.RemoveNumbers();
     Require((string)p.Range.Text==texts[i]+"\r");
    }
   }};
  }
  static bool OutsideTables(dynamic doc,int pos){
   dynamic adjacent=doc.Range(pos,pos).Tables;
   bool follows=false;
   for(int i=1;i<=(int)adjacent.Count;i++){
    dynamic r=adjacent[i].Range;
    if(pos>=(int)r.Start&&pos<(int)r.End)throw new NotSupportedException();
    if(pos==(int)r.End)follows=true;
   }
   return follows;
  }
  // Reserve space for complete numbers and identifiers. Give longer
  // explanatory columns the remaining space, with a cap on outliers.
  static readonly Regex TableToken=new Regex(@"[A-Za-z0-9+%-][A-Za-z0-9,./+%_-]*");
  static float TablePointSize(int cols)=>cols>=7?9f:10.5f;
  static float[] TableWidths(int cols,float available,List<Tuple<int,int,string>> values){
   var units=Enumerable.Repeat(2d,cols).ToArray();
   var minimum=Math.Min(34,available*.70/cols);
   var floor=Enumerable.Repeat(minimum,cols).ToArray();
   foreach(var v in values){
    double width=0;
    foreach(char c in v.Item3)width+=c<128 ? .55 : 1;
    int j=v.Item2-1;
    units[j]=Math.Max(units[j],Math.Min(36,width));
    foreach(Match token in TableToken.Matches(v.Item3)){
     if(token.Length<4||token.Length>20||!token.Value.Any(char.IsDigit))continue;
     double span=token.Value.Sum(c=>c==','||c=='.' ? .29 : c=='-' ? .40 : char.IsDigit(c) ? .56 : .65);
     floor[j]=Math.Max(floor[j],Math.Min(90,6+span*TablePointSize(cols)));
    }
   }
   var requested=floor.Sum();
   if(requested>available){
    double scale=(available-minimum*cols)/(requested-minimum*cols);
    return floor.Select(w=>(float)(minimum+(w-minimum)*scale)).ToArray();
   }
   double extra=(available-requested)/units.Sum();
   return floor.Select((w,i)=>(float)(w+units[i]*extra)).ToArray();
  }
  static void FitColumns(dynamic table,int cols,List<Tuple<int,int,string>> values,Args meta){
   dynamic page=table.Range.Sections[1].PageSetup;
   float available=(float)page.PageWidth-(float)page.LeftMargin-(float)page.RightMargin-(float)page.Gutter;
   if((int)page.TextColumns.Count>1)available=Math.Min(available,(float)page.TextColumns[1].Width);
   if(available>=cols*15&&available<=1584){
    var widths=TableWidths(cols,available,values);
    table.AllowAutoFit=false;
    for(int c=1;c<=cols;c++)table.Columns[c].SetWidth(widths[c-1],0);
    // Re-enabling AutoFit lets background layout shrink a short header
    // to one glyph per line and rewrites tblGrid after the receipt.
    table.PreferredWidthType=2;table.PreferredWidth=100f;
    meta["column_widths"]=widths;
   }
  }
  static void TableBody(dynamic doc,dynamic table,bool fresh=true){
   dynamic body=table.Range;
   body.Paragraphs.Style=doc.Styles[-1];
   if((int)body.ListFormat.ListType!=0)body.ListFormat.RemoveNumbers();
   if(fresh)body.Font.Reset();
   body.Font.Size=TablePointSize((int)table.Columns.Count);
   table.LeftPadding=2.5f;table.RightPadding=2.5f;
   dynamic p=body.ParagraphFormat;
   p.Reset();p.Alignment=0;p.KeepWithNext=0;p.KeepTogether=0;p.PageBreakBefore=0;
   p.SpaceBeforeAuto=0;p.SpaceAfterAuto=0;p.LineUnitBefore=0f;p.LineUnitAfter=0f;
   p.SpaceBefore=0f;p.SpaceAfter=0f;p.LineSpacingRule=0;p.DisableLineHeightGrid=-1;
   p.CharacterUnitFirstLineIndent=0f;p.FirstLineIndent=0f;
   table.Rows.AllowBreakAcrossPages=-1;
   Require((int)body.ParagraphFormat.OutlineLevel==10&&(int)body.ParagraphFormat.KeepWithNext==0);
  }
  static Plan AddTable(dynamic doc,Args a){
   int rows=Int(a,"rows",2),cols=Int(a,"cols",2);
   Require(rows>0&&cols>0&&cols<=63&&rows<=10000/cols);
   string where=Str(a,"position","end");
   int end=(int)doc.Content.End-1,at=where=="end"?end:where=="start"?0:int.Parse(where,CultureInfo.InvariantCulture);
   Require(at>=0&&at<=end);
   OutsideTables(doc,at);
   bool separate=false;
   for(int j=1;j<=(int)doc.Tables.Count;j++){
    dynamic r=doc.Tables[j].Range;
    if((int)r.End==at&&where=="end")separate=true;
    else Require(at<(int)r.Start||at>(int)r.End);
   }
   if(!separate&&at>0)Require(!((string)doc.Range(at-1,at).Text??"").Contains("\a"));
   int before=(int)doc.Tables.Count;
   string style=Str(a,"style","Table Grid");
   object resolved=string.IsNullOrEmpty(style)?null:style=="Table Grid"?doc.Styles[-155]:doc.Styles[style];
   int fit=Choice(Str(a,"autofit","window")??"fixed","fixed","content","window");
   var values=new List<Tuple<int,int,string>>();
   if(a.TryGetValue("data",out object data)){
    int i=0;
    foreach(ArrayList row in (ArrayList)data){
     i++;Require(i<=rows&&row.Count<=cols);
     for(int j=0;j<row.Count;j++){
      Require(!(row[j] is ArrayList||row[j] is Args));
      string value=Convert.ToString(row[j],CultureInfo.InvariantCulture)??"";
      Require(Plain(value)&&value.Length<=32767);values.Add(Tuple.Create(i,j+1,value));
     }
    }
   }
   var meta=new Args{{"rows",rows},{"cols",cols},{"position",where}};
   return new Plan{Count=1,Metadata=meta,Apply=()=>{
    if(separate){doc.Range(at,at).Text="\r";at++;}
    dynamic table=doc.Tables.Add(doc.Range(at,at),rows,cols,fit==0?0:1,fit);
    if(resolved!=null)table.Style=resolved;
    var expected=new string[rows,cols];
    foreach(var v in values){
     expected[v.Item1-1,v.Item2-1]=v.Item3;
     if(v.Item3.Length>0)table.Cell(v.Item1,v.Item2).Range.Text=v.Item3;
    }
    TableBody(doc,table);
    if(fit==2&&cols>1&&values.Count>0)FitColumns(table,cols,values,meta);
    Require((int)doc.Tables.Count==before+1&&(int)table.Range.Cells.Count==rows*cols);
    // Word emits the cell mark after each cell and another at row end.
    // One read avoids hundreds of round trips. Fall back for other modes.
    var text=new System.Text.StringBuilder();
    for(int row=0;row<rows;row++){
     for(int col=0;col<cols;col++)text.Append(expected[row,col]).Append("\r\a");
     text.Append("\r\a");
    }
    if((string)table.Range.Text!=text.ToString())
     foreach(var v in values)Require((string)table.Cell(v.Item1,v.Item2).Range.Text==v.Item3+"\r\a");
    meta["start"]=(int)table.Range.Start;meta["end"]=(int)table.Range.End;
   }};
  }
  sealed class Entry {
   internal int Row,Col;
   internal dynamic Cell;
  }
  static Plan Format(dynamic doc,Args a){
   int index=Int(a,"table_index",-1),total=doc.Tables.Count;
   if(index==-1)index=total;
   Require(index>0&&index<=total);
   dynamic table=doc.Tables[index],range=table.Range;
   int rows=table.Rows.Count,cols=table.Columns.Count;
   var edits=new List<Action>();var verify=new List<Func<bool>>();
   var cells=new List<Entry>();
   bool layout=a["tool"].Equals("pagepilot_table_layout");
   var meta=new Args{{"table_index",index}};
   if(layout&&Flag(a,"reset_body")){
    // An explicit repair for older documents. Never silently restyle an
    // existing table as part of header or formula changes.
    if(!(bool)table.Uniform||rows>10000/cols||(int)range.Tables.Count!=1||
       (int)range.Fields.Count!=0||(int)range.ContentControls.Count!=0||
       (int)range.InlineShapes.Count!=0||(int)range.Revisions.Count!=0||
       (int)range.ListFormat.ListType!=0)throw new NotSupportedException();
    string original=range.Text;
    var parts=original.Split(new[]{"\r\a"},StringSplitOptions.None);
    if(parts.Length!=rows*(cols+1)+1)throw new NotSupportedException();
    var values=new List<Tuple<int,int,string>>();
    for(int i=0;i<rows;i++)for(int j=0;j<cols;j++)
     values.Add(Tuple.Create(i+1,j+1,parts[i*(cols+1)+j]));
    edits.Add(()=>{
     TableBody(doc,table,false);
     FitColumns(table,cols,values,meta);
     Require((string)table.Range.Text==original);
     meta["body_cells"]=values.Count;
    });
   }
   bool grid=layout&&(Flag(a,"three_line")||Flag(a,"repeat_header")||a.ContainsKey("diagonal")||a.ContainsKey("formulas"));
   if(grid||a.ContainsKey("cell_bold")||a.ContainsKey("cell_shading")||a.ContainsKey("cell_alignment")){
    dynamic list=range.Cells;
    int count=list.Count;
    if(count>10000||(int)range.Tables.Count>1)throw new NotSupportedException();
    // On a rectangular grid a header-only update should not enumerate
    // the entire table twice, once in preview and again after approval.
    if(count==rows*cols&&(bool)table.Uniform){
     int through=grid?Int(a,"header_rows",1):0;
     foreach(string key in new[]{"cell_bold","cell_shading","cell_alignment"})
      if(a.TryGetValue(key,out var changes))foreach(ArrayList edit in (ArrayList)changes){
       int r=(int)edit[0];
       through=Math.Max(through,r==0?rows:r);
      }
     if(a.ContainsKey("formulas")||a.ContainsKey("diagonal"))through=rows;
     for(int i=0;i<Math.Min(through,rows)*cols;i++)
      cells.Add(new Entry{Row=i/cols+1,Col=i%cols+1,Cell=list[i+1]});
    }else{
     for(int i=1;i<=count;i++){
      dynamic cell=list[i];cells.Add(new Entry{Row=cell.RowIndex,Col=cell.ColumnIndex,Cell=cell});
     }
    }
   }
   if(a.ContainsKey("autofit")){
    int fit=Choice(Str(a,"autofit"),"fixed","content","window");
    edits.Add(()=>table.AutoFitBehavior(fit));
    verify.Add(()=>((bool)table.AllowAutoFit)==(fit!=0));
   }
   if(a.ContainsKey("table_alignment")){
    int al=Choice(Str(a,"table_alignment"),"left","center","right");
    edits.Add(()=>table.Rows.Alignment=al);
    verify.Add(()=>(int)table.Rows.Alignment==al);
   }
   if(a.TryGetValue("column_widths",out object widths)){
    int n=0;
    foreach(object raw in (ArrayList)widths){
     int c=++n;Require(c<=cols);float value=Num(raw,1,1584);
     dynamic column=table.Columns[c];
     edits.Add(()=>column.Width=value);
     verify.Add(()=>Math.Abs((float)column.Width-value)<1);
    }
   }
   if(a.ContainsKey("border_style")){
    int line=new[]{0,1,7,2,4,6}[Choice(Str(a,"border_style"),"none","single","double","dotted","dashed","thick")];
    foreach(int edge in new[]{-1,-2,-3,-4,-5,-6}){
     if((edge==-5&&rows==1)||(edge==-6&&cols==1))continue;
     edits.Add(()=>table.Borders[edge].LineStyle=line);
     verify.Add(()=>(int)table.Borders[edge].LineStyle==line);
    }
   }
   foreach(string key in new[]{"cell_alignment","cell_shading","cell_bold"}){
    if(!a.TryGetValue(key,out object changes))continue;
    foreach(ArrayList change in (ArrayList)changes){
     Require(change.Count==3);
     int r=(int)change[0],c=(int)change[1];Require(r>=0&&c>=0&&r<=rows&&c<=cols);
     var targets=cells.Where(x=>(r==0||x.Row==r)&&(c==0||x.Col==c)).ToList();
     Require(targets.Count>0&&edits.Count+targets.Count<=12000);
     int v;
     if(key=="cell_alignment")v=Choice((string)change[2],"left","center","right","justify");
     else if(key=="cell_bold")v=(bool)change[2]?-1:0;
     else{
      string s=(string)change[2];Require(Regex.IsMatch(s,@"\A#?[A-Fa-f0-9]{6}\z"));s=s.TrimStart('#');
      v=int.Parse(s.Substring(4,2)+s.Substring(2,2)+s.Substring(0,2),NumberStyles.HexNumber);
     }
     foreach(var entry in targets){
      dynamic cell=entry.Cell;
      if(key=="cell_bold"){edits.Add(()=>cell.Range.Font.Bold=v);verify.Add(()=>(int)cell.Range.Font.Bold==v);}
      else if(key=="cell_alignment"){edits.Add(()=>cell.Range.ParagraphFormat.Alignment=v);verify.Add(()=>(int)cell.Range.ParagraphFormat.Alignment==v);}
      else{edits.Add(()=>cell.Shading.BackgroundPatternColor=v);verify.Add(()=>(int)cell.Shading.BackgroundPatternColor==v);}
     }
    }
   }
   if(layout){
    int headings=Int(a,"header_rows",1);
    Require(headings>=0&&headings<=Math.Min(16,rows));
    if(Flag(a,"three_line")||Flag(a,"repeat_header"))Require(headings>0&&headings<rows);
    if(Flag(a,"keep_rows")){
     edits.Add(()=>table.Rows.AllowBreakAcrossPages=0);
     verify.Add(()=>(int)table.Rows.AllowBreakAcrossPages==0);
    }
    if(headings>0&&(Flag(a,"repeat_header")||Flag(a,"three_line"))){
     var lastHeader=cells.Last(c=>c.Row<=headings);
     dynamic header=doc.Range((int)range.Start,(int)lastHeader.Cell.Range.End-1);
     Require((int)header.Rows.Count==headings);
     if(Flag(a,"repeat_header")){
      edits.Add(()=>{header.Rows.HeadingFormat=-1;header.ParagraphFormat.KeepWithNext=-1;});
      verify.Add(()=>(int)header.Rows.HeadingFormat==-1);
     }
     if(Flag(a,"three_line")){
      edits.Add(()=>{
       table.Borders.Enable=0;
       foreach(int edge in new[]{-1,-3}){
        table.Borders[edge].LineStyle=1;table.Borders[edge].LineWidth=12;
       }
       header.Borders[-3].LineStyle=1;header.Borders[-3].LineWidth=6;
      });
      verify.Add(()=>(int)table.Borders[-1].LineWidth==12&&(int)table.Borders[-3].LineWidth==12&&
        (int)header.Borders[-3].LineWidth==6&&(int)table.Borders[-2].LineStyle==0&&(int)table.Borders[-4].LineStyle==0);
     }
    }
    if(a.TryGetValue("diagonal",out object diag)){
     var xy=(ArrayList)diag;Require(xy.Count==2);
     var entry=cells.Single(x=>x.Row==(int)xy[0]&&x.Col==(int)xy[1]);
     edits.Add(()=>entry.Cell.Borders[-7].LineStyle=1);
     verify.Add(()=>(int)entry.Cell.Borders[-7].LineStyle==1);
    }
    if(a.TryGetValue("formulas",out object list)){
     var formulas=(ArrayList)list;Require(formulas.Count<=32);
     var seen=new HashSet<Entry>();
     foreach(Args item in formulas){
      int r=Int(item,"row"),c=Int(item,"col");
      var entry=cells.Single(x=>x.Row==r&&x.Col==c);
      Require(seen.Add(entry));
      dynamic target=entry.Cell;
      Require((string)target.Range.Text=="\r\a"&&(int)target.Range.Fields.Count==0&&(int)target.Range.InlineShapes.Count==0);
      string formula=Str(item,"formula").ToUpperInvariant();
      Require(Regex.IsMatch(formula,@"\A=(SUM|AVERAGE|COUNT|MIN|MAX)\((ABOVE|LEFT|[A-Z]{1,2}[1-9][0-9]{0,4}:[A-Z]{1,2}[1-9][0-9]{0,4})\)\z"));
      edits.Add(()=>target.Formula(formula));
      verify.Add(()=>(int)target.Range.Fields.Count==1&&((string)target.Range.Fields[1].Code.Text).Replace(" ","").ToUpperInvariant().Contains(formula));
     }
    }
   }
   Require(edits.Count>0);
   return new Plan{Count=edits.Count,Metadata=meta,Apply=()=>{
    foreach(var change in edits)change();
    Require(verify.All(test=>test()));
   }};
  }
  // Never overwrite a PDF or accept a destination chosen by the model.
  static Plan Export(dynamic doc,Args a){
   string folder=Path.Combine(Connect.Data,"exports");
   string stem=Path.GetFileNameWithoutExtension((string)doc.Name);
   if(string.IsNullOrWhiteSpace(stem)||stem.IndexOfAny(Path.GetInvalidFileNameChars())>=0)stem="PagePilot";
   string path=Path.Combine(folder,stem.Substring(0,Math.Min(stem.Length,80))+"-"+DateTime.Now.ToString("yyyyMMdd-HHmmss")+"-"+Guid.NewGuid().ToString("N").Substring(0,8)+".pdf");
   var meta=new Args{{"path",path}};
   return new Plan{Metadata=meta,Apply=()=>{
    Directory.CreateDirectory(folder);
    if((File.GetAttributes(folder)&FileAttributes.ReparsePoint)!=0)throw new IOException();
    string tmp=Path.Combine(folder,Guid.NewGuid().ToString("N")+".pdf");
    try{
     doc.ExportAsFixedFormat(tmp,17,false,0,0,1,1,0,false,true,1,true,true,false);
     using(var stream=File.OpenRead(tmp)){
      var sig=new byte[5];Require(stream.Read(sig,0,5)==5&&System.Text.Encoding.ASCII.GetString(sig)=="%PDF-");
      stream.Seek(-Math.Min(stream.Length,512),SeekOrigin.End);
      using(var reader=new StreamReader(stream))Require(reader.ReadToEnd().Contains("%%EOF"));
     }
     File.Move(tmp,path);
    }finally{if(File.Exists(tmp))try{File.Delete(tmp);}catch{}}
   }};
  }
 }
}
