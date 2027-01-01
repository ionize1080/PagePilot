// Real Word + stdio, private fixture and a private host. Never click desktop coordinates.
using System;
using System.IO;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.Reflection;
using System.Threading.Tasks;
using F=System.Windows.Forms;
class WordCorrections {
 static IEnumerable<F.Control> Children(F.Control parent){
  foreach(F.Control child in parent.Controls){
   yield return child;
   foreach(var sub in Children(child))yield return sub;
  }
 }
 static BindingFlags Flags=BindingFlags.NonPublic|BindingFlags.Public|BindingFlags.Instance;
 [STAThread]static void Main(string[] args){
  bool live=args.Contains("--qwen-live"),headers=args.Contains("--headers"),large=args.Contains("--large");
  if(large&&!args.Contains("--compose"))throw new ArgumentException();
  bool compose=args.Contains("--compose"),merged=args.Contains("--merged"),drawing=args.Contains("--draw");
  bool repair=args.Contains("--repair"),tables=args.Contains("--tables")||repair,reopen=args.Contains("--reopen");
  if(reopen&&(!compose||args.Length!=2))throw new ArgumentException();
  if(tables&&(!compose||args.Length!=2))throw new ArgumentException();
  bool burst=args.Contains("--burst"),stress=args.Contains("--stress")||burst,charts=args.Contains("--charts")||stress,batch=args.Contains("--batch");
  if((charts||batch)&&(!compose||live||drawing||merged||charts&&batch))throw new ArgumentException();
  if(compose&&(headers||live&&merged)||drawing&&(!compose||live||merged))throw new ArgumentException();
  var runner=new F.Form{ShowInTaskbar=false,WindowState=F.FormWindowState.Minimized};
  runner.Shown+=async(s,e)=>{
   dynamic word=null,doc=null;object host=null;
   var timer=new F.Timer{Interval=80};
   try{
    string dist=Path.GetFullPath("dist"),qa=Path.GetFullPath(".temp/word-corrections-"+Guid.NewGuid().ToString("N"));
    Directory.CreateDirectory(qa);Console.WriteLine("QA "+qa);
    var asm=Assembly.LoadFrom(Path.Combine(dist,"PagePilot.dll"));
    var settings=asm.GetType("PagePilot.Configuration.RuntimeSettings");
    var config=Activator.CreateInstance(settings);
    foreach(string key in new[]{"DataDirectory","ProfileDirectory","LogDirectory"})settings.GetProperty(key).SetValue(config,Path.Combine(qa,key));
    asm.GetType("PagePilot.Configuration.RuntimePaths").GetMethod("Set").Invoke(null,new[]{config,(object)Path.Combine(qa,"runtime.json")});
    word=Activator.CreateInstance(Type.GetTypeFromProgID("Word.Application"));
    word.Visible=false;word.AutomationSecurity=3;word.DisplayAlerts=0;
    doc=word.Documents.Add();doc.SetCompatibilityMode(14);
    if(large){
     doc.Content.Text=string.Join("\r",Enumerable.Range(1,6000).Select(i=>"Record "+i+" "+new string('x',245)));
     doc.Content.NoProofing=1;
     doc.Sections[1].Headers[1].Range.Text="Stable header";
    }else if(drawing){
     doc.PageSetup.PaperSize=7;
     doc.PageSetup.TopMargin=doc.PageSetup.LeftMargin=doc.PageSetup.BottomMargin=doc.PageSetup.RightMargin=72f;
     doc.Content.Text="稿件审校与发布\r编辑团队\r\r审校流程\r\r版面配色与线条\r\r";
     foreach(int i in new[]{1,2,4,6}){
      dynamic para=doc.Paragraphs[i];
      para.Style=doc.Styles[i==1?-63:-2];para.Borders.Enable=0;
      para.Range.Font.NameAscii="Times New Roman";para.Range.Font.NameFarEast="微软雅黑";
      para.Range.Font.Size=i==1?19f:15f;para.Range.Font.Color=0;para.Range.Font.Bold=-1;
      para.Format.SpaceBefore=i==1?0f:9f;para.Format.SpaceAfter=6f;para.Format.KeepWithNext=-1;
      para.Format.DisableLineHeightGrid=-1;
     }
     doc.Paragraphs[3].Format.Alignment=1;
     foreach(int i in new[]{5,7}){
      dynamic para=doc.Paragraphs[i];
      para.Format.SpaceBefore=0f;para.Format.SpaceAfter=0f;para.Format.DisableLineHeightGrid=-1;
      para.Format.LineSpacingRule=4;para.Format.LineSpacing=2f;para.Range.Font.Size=1f;
     }
     doc.RemovePersonalInformation=true;
     doc.BuiltInDocumentProperties["Author"].Value="PagePilot";
    }else if(stress){
     doc.Content.Text="ABCXYZ\r"+string.Join("\r",Enumerable.Range(1,1200).Select(i=>"Paragraph "+i+" "+new string('x',80)))+"\r";
     doc.Content.NoProofing=1;
     doc.Paragraphs[1].Style=doc.Styles[-2];
     doc.Paragraphs[1].Format.Alignment=1;
     doc.Bookmarks.Add("FooterMark",doc.Paragraphs[1201].Range);
    }else if(compose&&merged){
     doc.Content.Text="Synthetic ledger\r";
     dynamic grid=doc.Tables.Add(doc.Range(0,0),50,5);
     grid.Cell(1,2).Merge(grid.Cell(1,3));grid.Cell(1,1).Merge(grid.Cell(2,1));
     grid.Cell(1,1).Range.Text="Group";grid.Cell(1,2).Range.Text="History";
     grid.Cell(3,2).Range.Text="13";grid.Cell(4,2).Range.Text="17";
     grid.Cell(49,5).Range.Text="Last";
    }else if(!compose){
    doc.Content.Text="Proof 77\rA=11.10 B=22.20\rC=33.30 D=44.40\rRepeat P P\rTail\r";
    doc.Content.NoProofing=1;
    int end=(int)doc.Content.End-1;
    dynamic table=doc.Tables.Add(doc.Range(end,end),2,2);
    table.Cell(1,1).Range.Text="11.10";table.Cell(2,2).Range.Text="44.40";
    if(headers){
     doc.PageSetup.DifferentFirstPageHeaderFooter=-1;doc.PageSetup.OddAndEvenPagesHeaderFooter=-1;
     dynamic section=doc.Sections[1],header=section.Headers[1],first=section.Headers[2],even=section.Headers[3];
     doc.Styles[-32].AutomaticallyUpdate=false;
     doc.Styles[-32].ParagraphFormat.Borders[-3].LineStyle=1;
     header.Range.Text="Example header";header.Range.Paragraphs[1].Style=doc.Styles[-32];
     dynamic selected=header.Range.Duplicate;selected.End=(int)selected.End-1;selected.Delete();
     if((int)header.Range.Paragraphs[1].Borders[-3].LineStyle==0)throw new Exception("Expected inherited border");
     header.Range.Paragraphs[1].Borders[-1].LineStyle=7;
     first.Range.Text="First";first.Range.Paragraphs[1].Borders[-3].LineStyle=7;
     even.Range.Text="Even";even.Range.Paragraphs[1].Borders[-3].LineStyle=1;
     first.Shapes.AddLine(1f,1f,81f,1f,first.Range);
     dynamic foot=section.Footers[1],number=foot.Range.Duplicate;
     number.Collapse(1);foot.Range.Fields.Add(number,33);foot.Range.Paragraphs[1].Borders[-1].LineStyle=1;
     dynamic second=doc.Sections.Add();
     second.Headers[1].LinkToPrevious=true;
     dynamic third=doc.Sections.Add();
     third.Headers[1].LinkToPrevious=false;
     third.Headers[1].Range.Text="Third";third.Headers[1].Range.Paragraphs[1].Borders[-3].LineStyle=1;
     dynamic r=third.Headers[1].Range.Duplicate;r.Collapse(1);
     dynamic grid=doc.Tables.Add(r,1,1);grid.Borders.Enable=1;grid.Cell(1,1).Range.Text="Keep";
    }
    }
    if(reopen){
     doc.Close(0);
     var fixture=Path.GetFullPath(Environment.GetEnvironmentVariable("PP_CHART_FIXTURE"));
     if(!fixture.StartsWith(Path.GetFullPath(".temp")+Path.DirectorySeparatorChar+"word-corrections-",StringComparison.OrdinalIgnoreCase)||
         Path.GetFileName(fixture)!="proof.docx")throw new ArgumentException("Use a synthetic test chart");
     var copy=Path.Combine(qa,"proof.docx");
     File.Copy(fixture,copy);
     doc=word.Documents.Open(copy,ReadOnly:false,AddToRecentFiles:false);
    }else if(repair){
     doc.Close(0);
     var source=Path.GetFullPath(Environment.GetEnvironmentVariable("PP_VNC_SUITE1"));
     if(!source.StartsWith(Path.GetFullPath(".temp")+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)||
        Path.GetFileName(source)!="s1.docx")throw new ArgumentException("Use a private Suite 1 copy");
     var copy=Path.Combine(qa,"proof.docx");
     File.Copy(source,copy);
     doc=word.Documents.Open(copy,ReadOnly:false,AddToRecentFiles:false);
    }else if(!live)doc.SaveAs2(Path.Combine(qa,"proof.docx"),16,AddToRecentFiles:false);
    word.Selection.SetRange(0,0);
    var type=asm.GetType("PagePilot.Connect");
    host=Activator.CreateInstance(type);type.GetField("App",Flags).SetValue(host,word);
    var control=new F.Control();var hwnd=control.Handle;type.GetField("Dispatcher",Flags).SetValue(host,control);
    if(compose&&!live){
     type.GetField("approvalDocument",Flags).SetValue(host,doc);
     type.GetField("AutoApprove",Flags).SetValue(host,true);
    }
    type.GetMethod("StartBridge",Flags).Invoke(host,null);
    var start=new ProcessStartInfo(Path.Combine(dist,"Python","python.exe"),compose?"-u tests/word_composition.py"+(merged?" --merged":drawing?" --draw":burst?" --stress --burst":stress?" --stress":charts?" --charts":batch?" --batch":""):headers?"-u tests/header_lines.py":"-u tests/word_corrections.py"){
      UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Environment.CurrentDirectory};
    if(tables)start.Arguments+=repair?" --repair":" --tables";
    if(reopen)start.Arguments+=" --reopen";
    if(large)start.EnvironmentVariables["PAGEPILOT_TEST_LARGE"]="1";
    if(live){
     start.FileName=Path.Combine(dist,"Browser","electron.exe");
     start.Arguments="tests/desktop-upgrade.cjs --qwen-live --word-corrections"+(headers?" --headers":compose?" --compose":"");
     start.EnvironmentVariables["PAGEPILOT_QA_QWEN"]="qwen3.8-flash";
    }
    foreach(var key in new[]{"PipeName","Token"})
      start.EnvironmentVariables[key=="PipeName"?"PAGEPILOT_PIPE":"PAGEPILOT_TOKEN"]=(string)type.GetField(key,Flags).GetValue(host);
    start.EnvironmentVariables["PAGEPILOT_LOGS"]=Path.Combine(qa,"LogDirectory");
    start.EnvironmentVariables["PAGEPILOT_DATA"]=Path.Combine(qa,"DataDirectory");
    start.EnvironmentVariables["PP_PROOF"]=qa;start.EnvironmentVariables["PYTHONUTF8"]="1";
    int approvals=0;
    timer.Tick+=(ts,te)=>{
     var dialog=F.Application.OpenForms.Cast<F.Form>().FirstOrDefault(f=>f.Text=="PagePilot · 批准文档操作");
     if(dialog==null)return;
     var text=Children(dialog).OfType<F.TextBox>().Single().Text;
     ++approvals;
     if(compose){
      var allowed=new[]{"word_live_insert_paragraphs","word_live_add_table","pagepilot_table_layout"};
      if(!live||approvals>3||!text.StartsWith(allowed[approvals-1]+Environment.NewLine)||!Equals(word.ActiveDocument,doc)){dialog.Close();return;}
      Children(dialog).OfType<F.Button>().First(b=>b.Text=="批准此次操作").PerformClick();
      return;
     }
     if(headers){
      bool expected=approvals==1?text.StartsWith("移除页眉段落边框 · 1 处")&&text.Contains("1–2 节")&&text.Contains("下边框"):
        !live&&approvals==2&&text.StartsWith("移除页脚段落边框 · 1 处");
      if(!expected||!Equals(word.ActiveDocument,doc)){Console.WriteLine("Unexpected approval");dialog.Close();return;}
      word.Selection.SetRange(1,4);
      Children(dialog).OfType<F.Button>().First(b=>b.Text=="批准此次操作").PerformClick();
      return;
     }
     if(live){
      if(!text.StartsWith("替换正文 · 4 处")||approvals>2||!Equals(word.ActiveDocument,doc)){
       dialog.Close();return;
      }
      if(approvals==1)doc.Paragraphs[5].Range.InsertBefore("User edit ");
      else word.Selection.SetRange(2,3);
      Children(dialog).OfType<F.Button>().First(b=>b.Text=="批准此次操作").PerformClick();
      return;
     }
     if(approvals==1||approvals==4)word.Selection.SetRange(1,4);
     if(approvals==2)doc.Paragraphs[5].Range.InsertBefore("User edit ");
     if(approvals==3)word.Selection.SetRange(1,4);
     if(approvals>=7&&(!text.Contains("draft.docx")||!text.StartsWith(approvals==7?"search_and_replace":"track_replace"))){dialog.Close();return;}
     if(approvals==4&&!text.Contains("4 处")){Console.WriteLine("Bad approval preview");dialog.Close();return;}
     var choice=approvals==5?"拒绝":"批准此次操作";
     Children(dialog).OfType<F.Button>().First(b=>b.Text==choice).PerformClick();
    };
    timer.Start();
    if(!live){start.RedirectStandardError=true;start.RedirectStandardOutput=true;}
    var excelBefore=Process.GetProcessesByName("EXCEL").Select(x=>x.Id).ToArray();
    var excelNew=new HashSet<int>();
    using(var child=Process.Start(start)){
     if(!live){
      child.ErrorDataReceived+=(sender,line)=>Console.WriteLine(line.Data);child.BeginErrorReadLine();
      child.OutputDataReceived+=(sender,line)=>Console.WriteLine(line.Data);child.BeginOutputReadLine();
     }
     var stop=DateTime.UtcNow.AddSeconds(charts?1000:tables?480:live?340:batch?320:145);
     while(!child.HasExited){
      if(charts)foreach(var p in Process.GetProcessesByName("EXCEL"))using(p)if(!excelBefore.Contains(p.Id))excelNew.Add(p.Id);
      if(DateTime.UtcNow>stop){child.Kill();throw new Exception("Word correction test timeout");}
      await Task.Delay(60);
     }
     if(child.ExitCode!=0||approvals!=(compose?(live?3:0):headers?(live?1:2):(live?2:8)))throw new Exception("Word correction test failed; approvals="+approvals);
    }
    if(compose){
     string saved=Path.Combine(qa,"proof.docx");
     if(charts){
      Console.WriteLine("New Excel PIDs sampled during test: "+excelNew.Count);
      if((int)word.Documents.Count!=1||!Equals(word.ActiveDocument,doc))throw new Exception("Document leaked or changed");
     }
     if(large){
      if(!(bool)doc.Undo(1)||((string)doc.Content.Text).Contains("line-8")||((string)doc.Content.Text).Contains("line-7")== (Environment.GetEnvironmentVariable("PAGEPILOT_TEST_COMPOSE_BATCH")=="1"))throw new Exception("Large undo");
      if(!(bool)doc.Redo(1)||!((string)doc.Content.Text).Contains("line-8"))throw new Exception("Large redo");
     }
     if(stress){
      if(!(bool)doc.Undo(1)||(string)doc.InlineShapes[1].Chart.SeriesCollection(8).Name!="Team 8")throw new Exception("Series undo");
      if(burst)for(int i=1;i<=8;i++)if((string)doc.InlineShapes[1].Chart.SeriesCollection(i).Name!="Team "+i)throw new Exception("Incomplete batch undo");
      Console.WriteLine("PASS final series update is one undo unit");
     }
     if(live){
      if((bool)doc.Saved)throw new Exception("Unexpected model save");
      doc.SaveAs2(saved,16,AddToRecentFiles:false);
     }
     doc.Close(0);doc=word.Documents.Open(saved,ReadOnly:true,AddToRecentFiles:false);
     if(reopen){
      dynamic chart=doc.InlineShapes[1].Chart;
      if((string)chart.SeriesCollection(1).Name!="Reopened A"||(int)chart.SeriesCollection(2).Points().Count!=4||
         (int)doc.InlineShapes.Count!=10)throw new Exception("Reopened series update");
      Console.WriteLine("PASS reopened workbook and resized series persisted");return;
     }
     if(tables){
      if((int)doc.Tables.Count!=4||!(bool)doc.Saved||
         (repair?(int)doc.InlineShapes.Count!=1:
          (int)doc.Paragraphs[1].OutlineLevel!=1||!((string)doc.Content.Text).Contains("Final after second save")))
       throw new Exception("Table or second save readback");
      int cells=0;
      for(int i=1;i<=4;i++){
       dynamic table=doc.Tables[i],p=table.Range.ParagraphFormat;
       if((int)p.OutlineLevel!=10||(int)table.Cell(1,1).Range.ParagraphFormat.KeepWithNext==0||
          (int)table.Cell(2,1).Range.ParagraphFormat.KeepWithNext!=0||(int)p.KeepTogether!=0||(int)p.PageBreakBefore!=0||
          (float)p.SpaceBefore>1||(float)p.SpaceAfter>1)throw new Exception("Inherited heading");
       // Whole-table Font.Size can include synthetic end-of-row marks
       // (wdUndefined). Check each real cell, including the header.
       dynamic physical=table.Range.Cells;
       int length=physical.Count;
       float size=(int)table.Columns.Count>=7?9f:10.5f;
       for(int k=1;k<=length;k++)
        if((float)physical[k].Range.Font.Size!=size)throw new Exception("Unexpected size at "+i+"/"+k);

       cells+=(int)table.Range.Cells.Count;
       for(int j=1;j<=(int)table.Columns.Count;j++)Console.Write(Math.Round((float)table.Columns[j].Width)+" ");
       Console.WriteLine();
      }
      int pages=doc.ComputeStatistics(2);
      Console.WriteLine("PASS disk readback, body cells="+cells+" pages="+pages);
      if(cells!=287||pages>10)throw new Exception("Unexpected table pagination");
      return;
     }
     if(large){
      if((int)doc.Paragraphs.Count!=6008||!((string)doc.Content.Text).Contains("line-8")||
          !((string)doc.Sections[1].Headers[1].Range.Text).Contains("Stable header"))throw new Exception("Large save");
      Console.WriteLine("PASS 6008 paragraphs, header, Undo, Redo and disk readback");return;
     }
     if(stress){
      if((int)doc.InlineShapes.Count!=1||(int)doc.Paragraphs.Count!=1202||(string)doc.Paragraphs[1].Range.Text!="ABC/XYZ\r"||
         (int)doc.Paragraphs[1].OutlineLevel!=1||(int)doc.Paragraphs[1].Format.Alignment!=1||
         !(bool)doc.Bookmarks.Exists("FooterMark")||(string)doc.InlineShapes[1].Chart.SeriesCollection(8).Name!="系列 8 & <8>")
        throw new Exception("Chart stress readback");
      Console.WriteLine("PASS large chart, middle of heading, 1202 paragraphs, bookmark, alignment, one open document");return;
     }
     if(charts){
      if((int)doc.InlineShapes.Count!=10||!((string)doc.Content.Text).Contains("Figure 10"))throw new Exception("Missing figures");
      dynamic first=doc.InlineShapes[1].Chart,last=doc.InlineShapes[10].Chart;
      if((string)first.SeriesCollection(1).Name!="A2"||(string)first.SeriesCollection(2).Name!="B2"||
         (double)first.Axes(2,1).MaximumScale!=8||(int)last.SeriesCollection(2).AxisGroup!=2)throw new Exception("Chart readback");
      Console.WriteLine("PASS 10 charts, updated series and secondary axis after Word reopen");return;
     }
     if(batch){
      if((int)doc.Paragraphs.Count!=53||(int)doc.Paragraphs[3].OutlineLevel!=1)throw new Exception("Batch readback");
      dynamic output=word.Documents.Open(Path.Combine(qa,"combined.docx"),ReadOnly:true,AddToRecentFiles:false);
      try{
       if((int)output.Sections.Count!=12||!((string)output.Content.Text).Contains("Source 12"))throw new Exception("Merge readback");
      }finally{output.Close(0);}
      Console.WriteLine("PASS Word reopened 53 paragraphs and 12 ordered sources, no prompt");return;
     }
     if(drawing){
      if((int)doc.CompatibilityMode!=14||(int)doc.InlineShapes.Count!=1||(int)doc.Shapes.Count!=2||
         (int)doc.InlineShapes[1].SmartArt.AllNodes.Count!=4)throw new Exception("Missing drawings");
      doc.ExportAsFixedFormat(Path.Combine(qa,"word-preview.pdf"),17);
      Console.WriteLine("PASS native diagram showcase saved and reopened");return;
     }
     if((int)doc.CompatibilityMode!=14||(int)doc.Tables.Count!=1)throw new Exception("Document changed");
     if(live){
      dynamic t=doc.Tables[1];
      if(!((string)doc.Content.Text).StartsWith("Review\rAlpha\rBeta\r")||
         (int)t.Range.Cells.Count!=6||(string)t.Cell(1,1).Range.Text!="Item\r\a"||
         (string)t.Cell(2,2).Range.Text!="13\r\a"||(string)t.Cell(3,2).Range.Text!="17\r\a"||
         (int)t.Rows[1].HeadingFormat==0||(int)t.Borders[-1].LineWidth!=12)throw new Exception("Live composition readback");
      Console.WriteLine("PASS Qwen blank document composition and saved table verification");
     }else if(merged){
      if((int)doc.Tables[1].Range.Cells.Count!=248||(int)doc.Tables[1].Rows.Count!=50||
       !(bool)doc.Tables[1].Cell(49,5).Range.Text.Contains("Last"))throw new Exception("Merged grid changed");
     }else if((int)doc.InlineShapes.Count!=1||(int)doc.Shapes.Count!=1||
        !((string)doc.Content.Text).StartsWith("Heading\rOne\rTwo\rThree\r"))throw new Exception("Reopened figure or paragraph mismatch");
     if(!live&&!merged){
      dynamic a=doc.Paragraphs[2].Format,b=doc.Paragraphs[3].Format,c=doc.Paragraphs[4].Format;
      if((int)a.Alignment!=3||(int)a.DisableLineHeightGrid!= -1||(int)a.KeepTogether!= -1||
         (float)a.CharacterUnitFirstLineIndent!=2f||(float)a.LineUnitBefore!=.5f||(float)a.LineSpacing!=15f||
         (float)b.FirstLineIndent!=36f||(float)b.LeftIndent!=36f||(int)b.LineSpacingRule!=4||
         (float)b.SpaceBefore!=3f||(int)c.LineSpacingRule!=3||(float)c.CharacterUnitFirstLineIndent!= -1.5f)
        throw new Exception("Paragraph units or inherited alignment changed on reopen");
      Console.WriteLine("PASS spacing and effective alignment after reopen");
     }
     Console.WriteLine("PASS Word reopened the saved artifact in mode 14");return;
    }
    if(headers){
     if((bool)doc.Saved)throw new Exception("Unexpected save");
     string path=Path.Combine(qa,"after.docx");doc.SaveAs2(path,16);doc.Close(0);
     doc=word.Documents.Open(path,ReadOnly:true,AddToRecentFiles:false);
     dynamic primary=doc.Sections[1].Headers[1].Range;
     if(!string.IsNullOrWhiteSpace((string)primary.Text)||(int)primary.Paragraphs[1].Borders[-3].LineStyle!=0||
        (int)primary.Paragraphs[1].Borders[-1].LineStyle!=7||(int)doc.Styles[-32].ParagraphFormat.Borders[-3].LineStyle==0||
        !(bool)doc.Sections[2].Headers[1].LinkToPrevious||(int)doc.Sections[2].Headers[1].Range.Paragraphs[1].Borders[-3].LineStyle!=0||
        (bool)doc.Sections[3].Headers[1].LinkToPrevious||(int)doc.Sections[3].Headers[1].Range.Tables.Count!=1||
        !(bool)doc.Sections[3].Headers[1].Range.Text.Contains("Keep")||
        !(bool)doc.Sections[1].Headers[2].Range.Text.Contains("First")||(int)doc.Sections[1].Headers[2].Range.ShapeRange.Count<1||
        (int)doc.Sections[1].Headers[2].Range.Paragraphs[1].Borders[-3].LineStyle!=7||
        (int)doc.Sections[1].Headers[3].Range.Paragraphs[1].Borders[-3].LineStyle!=1||
        (int)doc.Sections[1].Footers[1].Range.Fields.Count!=1||
        (int)doc.Sections[1].Footers[1].Range.Paragraphs[1].Borders[-1].LineStyle!=(live?1:0))throw new Exception("Header readback failed");
     Console.WriteLine("PASS disk reopen, empty styled paragraph, opposite edge, first/even, linked and independent stories, table, line shape and PAGE field");
     return;
    }
    if(live){
     if(!((string)doc.Content.Text).StartsWith("Proof 77\rA=7.0 B=930.20\rC=35 D=555.55\rRepeat P P\rUser edit Tail\r")
        ||!(bool)doc.Tables[1].Cell(1,1).Range.Text.Contains("11.10")||(bool)doc.Saved)
      throw new Exception("Live content differs");
     Console.WriteLine("PASS live Qwen 3.8, approval conflict, 4/4 corrections, user edit and table retained");
     return;
    }
    dynamic edited=word.Documents.Open(Path.Combine(qa,"draft.docx"),ReadOnly:true,AddToRecentFiles:false);
    try{
     if((int)edited.Revisions.Count<2)throw new Exception("Tracked changes missing");
     edited.Revisions.AcceptAll();
     if(((string)edited.Content.Text).Trim()!="开头丙丁甲及丙丁甲")throw new Exception("Tracked text differs");
     Console.WriteLine("PASS tracked DOCX opened in Word and accepted changes read back");
    }finally{edited.Close(0);}
    if(!(bool)doc.Saved)throw new Exception("Expected explicit save");
    var stable=(string)doc.Content.Text;
    var mutate=asm.GetType("PagePilot.ObjectTools").GetMethod("Mutate",BindingFlags.Static|BindingFlags.NonPublic);
    Action fault=()=>{doc.Range(0,5).Text="Test rollback";throw new InvalidOperationException("injected failure");};
    var result=mutate.Invoke(null,new object[]{doc,"rollback test",fault,null,0});
    if((string)result.GetType().GetProperty("status").GetValue(result)!="not_applied"||(string)doc.Content.Text!=stable)
     throw new Exception("Partial write rollback not verified");
    Console.WriteLine("PASS verified rollback of an injected mid-edit failure");
    Console.WriteLine("PASS approval UI, selection, real document edits, disk readback");
   }catch(Exception ex){Console.WriteLine(ex);Environment.ExitCode=1;}
   finally{
    timer.Dispose();
    if(host!=null)try{host.GetType().GetMethod("Shutdown",Flags).Invoke(host,null);}catch{}
    if(doc!=null)doc.Close(0);
    if(word!=null&&(int)word.Documents.Count==0)word.Quit(0);
    runner.Close();
   }
  };
  F.Application.Run(runner);
 }
}
