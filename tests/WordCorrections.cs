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
  bool live=args.Contains("--qwen-live"),headers=args.Contains("--headers");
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
    if(!live)doc.SaveAs2(Path.Combine(qa,"proof.docx"),16);
    word.Selection.SetRange(0,0);
    var type=asm.GetType("PagePilot.Connect");
    host=Activator.CreateInstance(type);type.GetField("App",Flags).SetValue(host,word);
    var control=new F.Control();var hwnd=control.Handle;type.GetField("Dispatcher",Flags).SetValue(host,control);
    type.GetMethod("StartBridge",Flags).Invoke(host,null);
    var start=new ProcessStartInfo(Path.Combine(dist,"Python","python.exe"),headers?"-u tests/header_lines.py":"-u tests/word_corrections.py"){
      UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=Environment.CurrentDirectory};
    if(live){
     start.FileName=Path.Combine(dist,"Browser","electron.exe");
     start.Arguments="tests/desktop-upgrade.cjs --qwen-live --word-corrections"+(headers?" --headers":"");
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
    using(var child=Process.Start(start)){
     if(!live){
      child.ErrorDataReceived+=(sender,line)=>Console.WriteLine(line.Data);child.BeginErrorReadLine();
      child.OutputDataReceived+=(sender,line)=>Console.WriteLine(line.Data);child.BeginOutputReadLine();
     }
     var stop=DateTime.UtcNow.AddSeconds(live?340:145);
     while(!child.HasExited){
      if(DateTime.UtcNow>stop){child.Kill();throw new Exception("Word correction test timeout");}
      await Task.Delay(60);
     }
     if(child.ExitCode!=0||approvals!=(headers?(live?1:2):(live?2:8)))throw new Exception("Word correction test failed; approvals="+approvals);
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
