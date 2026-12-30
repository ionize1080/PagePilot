using System;
using System.IO;
using System.Reflection;
using System.Diagnostics;
using System.Threading.Tasks;
using F=System.Windows.Forms;
class NativeChatboxIntegration {
 static BindingFlags Flags=BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Instance|BindingFlags.Static;
 [STAThread]static void Main(string[] args){
  var form=new F.Form{ShowInTaskbar=false,WindowState=F.FormWindowState.Minimized};
  form.Shown+=async(s,e)=>{dynamic word=null,doc=null;object host=null;Process process=null;try{
   bool workspaceSend=args.Length>2&&args[2]=="workspace-send";
   bool storm=args.Length>2&&System.Text.RegularExpressions.Regex.IsMatch(args[2],"^agent-storm[0-9a-z]+$");
   bool packed=storm||args.Length>2&&args[2]=="agent-packed";
   bool compare=packed||args.Length>2&&(args[2]=="agent-compare"||args[2]=="agent-errors");
   bool ds=compare&&args[1]=="--deepseek-profile";
   bool port=compare||args.Length>2&&args[2]=="agent-port";
   bool general=port||args.Length>2&&args[2]=="agent-general";
   bool agent=general||args.Length>2&&args[2]=="agent";
   string root=Path.GetFullPath(args[0]),qa=Path.Combine(root,".temp",compare?Path.Combine(args[2],ds?"ds":"qw"):port?"agent-port":general?"agent-general":agent?"agent-live":workspaceSend?"workspace-send-live":"native-chatbox");Directory.CreateDirectory(qa);
   var assembly=Assembly.LoadFrom(Path.Combine(root,"dist","PagePilot.dll"));
   var configType=assembly.GetType("PagePilot.Configuration.RuntimeSettings");object config=Activator.CreateInstance(configType);
   string profile=Path.Combine(qa,"profile-"+Process.GetCurrentProcess().Id);
   foreach(var pair in new[]{new[]{"DataDirectory","data"},new[]{"ProfileDirectory",Path.GetFileName(profile)},new[]{"LogDirectory","logs"}})configType.GetProperty(pair[0]).SetValue(config,Path.Combine(qa,pair[1]));
   assembly.GetType("PagePilot.Configuration.RuntimePaths").GetMethod("Set").Invoke(null,new[]{config,(object)Path.Combine(qa,"runtime.json")});
   word=Activator.CreateInstance(Type.GetTypeFromProgID("Word.Application"));word.Visible=false;word.DisplayAlerts=0;word.AutomationSecurity=3;
   doc=word.Documents.Add();doc.Content.Text="Synthetic research report. Source references are in the PagePilot workspace.\r";
   dynamic end=doc.Range((int)doc.Content.End-1,(int)doc.Content.End-1);
   if(!workspaceSend&&!agent)doc.InlineShapes.AddOLEObject(ClassType:"Package",FileName:Path.Combine(root,".temp","workspace-tests","references","text.pdf"),LinkToFile:false,DisplayAsIcon:true,Range:end);
   doc.SaveAs2(Path.Combine(qa,"report-qa.docx"),16);
   string originalText=(string)doc.Content.Text;
   var type=assembly.GetType("PagePilot.Connect");host=Activator.CreateInstance(type);type.GetField("App",Flags).SetValue(host,word);type.GetField("Current",Flags).SetValue(null,host);
   var control=new F.Control();var hwnd=control.Handle;type.GetField("Dispatcher",Flags).SetValue(host,control);
   type.GetField("AutoApprove",Flags).SetValue(host,!workspaceSend&&!general);type.GetField("approvalDocument",Flags).SetValue(host,doc);type.GetMethod("StartBridge",Flags).Invoke(host,null);
   var start=new ProcessStartInfo(Path.Combine(root,"dist","Browser","electron.exe"),"\""+Path.Combine(root,"tests",agent?"agent-live.cjs":workspaceSend?"workspace-send-live.cjs":"native-chatbox.cjs")+"\""){UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden,WorkingDirectory=root};
   start.EnvironmentVariables["PAGEPILOT_PIPE"]=(string)type.GetField("PipeName",Flags).GetValue(host);start.EnvironmentVariables["PAGEPILOT_TOKEN"]=(string)type.GetField("Token",Flags).GetValue(host);
   start.EnvironmentVariables["PAGEPILOT_ROOT"]=Path.Combine(root,"dist");start.EnvironmentVariables["PAGEPILOT_PROFILE"]=profile;start.EnvironmentVariables["PAGEPILOT_DATA"]=Path.Combine(qa,"data");start.EnvironmentVariables["PAGEPILOT_LOGS"]=Path.Combine(qa,"logs");start.EnvironmentVariables["PAGEPILOT_QA_KEY_PATH"]=Path.GetFullPath(args[1]);
   if(ds)start.EnvironmentVariables["PAGEPILOT_QA_KEY_PATH"]="--deepseek-profile";
   bool errorCase=compare&&args[2]=="agent-errors";
   string progress=Path.Combine(qa,"progress.log");
   if(errorCase||storm)File.WriteAllText(progress,"");
   process=Process.Start(start);var deadline=DateTime.UtcNow.AddMinutes(compare?26:agent?16:8);
   bool locked=false;
   while(!process.HasExited){
    if(DateTime.UtcNow>deadline){process.Kill();throw new Exception("Actual Chatbox QA timed out");}
    if(storm&&!locked&&File.Exists(Path.Combine(qa,"arm-lock"))){
      var name=File.ReadAllText(Path.Combine(qa,"arm-lock"));
      if(System.Text.RegularExpressions.Regex.IsMatch(name,"^[0-9a-f]{32}$")){
       var file=Path.Combine(profile,"Workspaces",".tasks",name+".json");
       if(File.Exists(file)){
        using(var handle=File.Open(file,FileMode.Open,FileAccess.Read,FileShare.ReadWrite)){
         File.WriteAllText(Path.Combine(qa,"locked"),"yes");
         for(int i=0;i<80&&!File.Exists(file+".recovery");i++)await Task.Delay(25);
         if(File.Exists(file+".recovery"))File.WriteAllText(Path.Combine(qa,"journal-ok"),"yes");
        }
        locked=true;
       }
      }
    }
    await Task.Delay(100);
   }
   if(process.ExitCode!=0)throw new Exception("Actual Chatbox QA exit "+process.ExitCode);
   if(errorCase&&!File.ReadAllText(progress).Contains(Environment.GetEnvironmentVariable("PAGEPILOT_QA_RECEIPT")=="1"
    ?"PASS confirmed rejection and one corrected publication"
    :"PASS real MCP failure followed by success, simulated chat save lock, steering, delivered DOCX, one assistant answer"))
    throw new Exception("Renderer did not confirm recovery and publication");
   string text=(string)doc.Content.Text;File.WriteAllText(Path.Combine(qa,"word-result.txt"),text);
   if(storm&&!File.ReadAllText(progress).Contains("PASS delivery run completed"))throw new Exception("Renderer did not confirm long task completion");
   if(general){if(text!=originalText)throw new Exception("General task changed active Word"); Console.WriteLine("PASS independent deliverables, active Word unchanged");}
   else if(agent){if(!text.Contains(originalText.Trim())||!text.Contains("165")||!text.Contains("731")||text.Split(new[]{"研究汇编"},StringSplitOptions.None).Length!=2)throw new Exception("Word report or original sentinel mismatch");doc.Save();Console.WriteLine("PASS real Chatbox harness + approved research report in Word");}
   else if(workspaceSend){if(text!=originalText||(int)doc.InlineShapes.Count!=0)throw new Exception("Read-only workspace test changed Word");Console.WriteLine("PASS actual Chatbox sends + configured API + native Excel MCP; Word unchanged");}
   else{if(!text.Contains("50")||!text.Contains("45")||!text.Contains("Synthetic research report")||text.Length<120||(int)doc.InlineShapes.Count!=1)throw new Exception("Analysis conclusion or original content not verified in real Word");doc.Save();Console.WriteLine("PASS actual Chatbox streaming Qwen + workspace analysis + approved MCP writes to real Word");}
  }catch(Exception ex){Console.Error.WriteLine(ex);Environment.ExitCode=1;}finally{if(host!=null)try{host.GetType().GetMethod("Shutdown",Flags).Invoke(host,null);}catch{}if(doc!=null)try{doc.Close(0);}catch{}if(word!=null)try{word.Quit(0);}catch{}form.Close();}};
  F.Application.Run(form);
 }
}
