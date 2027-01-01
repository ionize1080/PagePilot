using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using System.Web.Script.Serialization;
using Office=Microsoft.Office.Core;
using Extensibility;
using PagePilot.Configuration;
namespace PagePilot {
 [ComVisible(true),Guid("0E057EBB-B35B-4A31-9B65-3DF44E8034CE"),ProgId("PagePilot.Connect"),ClassInterface(ClassInterfaceType.AutoDispatch)]
 public sealed class Connect:IDTExtensibility2,Office.IRibbonExtensibility,Office.ICustomTaskPaneConsumer {
  public static Connect Current;
  internal dynamic App;
  internal Control Dispatcher;
  internal bool AutoApprove;
  internal string Token;
  internal string PipeName;
  internal static string Root=>Path.GetDirectoryName(typeof(Connect).Assembly.Location);
  internal static string Data=>RuntimePaths.Current.DataDirectory;
  internal static JavaScriptSerializer Json()=>new JavaScriptSerializer{MaxJsonLength=16*1024*1024};
  private Office.ICTPFactory factory;
  private readonly Dictionary<string,Office.CustomTaskPane> panes=new Dictionary<string,Office.CustomTaskPane>();
  private bool pendingAI,pendingProvider;private string pendingPrompt;
  private Process settingsProcess;private Stopwatch settingsStartup;private IntPtr settingsHandle;internal double SettingsReadyMs;private Office.IRibbonUI ribbon;private Office.CustomTaskPane aiPane;private AiPane aiControl;private IntPtr aiHandle;
  internal NavigationAppearance NavigationStyle=new NavigationAppearance();internal int NavigationStyleVersion;
  private long aiOwner;internal int Theme=0,NavigationGap=36;internal string AiMode="window";private object approvalDocument;private bool approvalPending;private long stateRevision;
  public void RibbonLoaded(Office.IRibbonUI value){ribbon=value;Log("RibbonLoaded");Health(ribbonReady:true);}
  private void Health(string word=null,bool ready=false,bool ribbonReady=false)=>HostHealth.Update(typeof(Connect).Assembly.Location,typeof(Connect).Assembly.GetName().Version.ToString(),word,ready,ribbonReady);
  public object RibbonImage(Office.IRibbonControl control){IntPtr window=IntPtr.Zero;try{window=WordWindows.Handle(App.ActiveWindow);}catch{}return RibbonIcons.Picture(control.Id,window,Theme);}
  private void LoadPreferences(){try{var p=Json().Deserialize<Dictionary<string,object>>(File.ReadAllText(Path.Combine(Data,"preferences.json")));Theme=Convert.ToInt32(p["theme"]);NavigationGap=Convert.ToInt32(p["navigationGap"]);AiMode=Convert.ToString(p["aiMode"]);if(p.ContainsKey("navigationAppearance")){var style=Json().Deserialize<NavigationAppearance>(Json().Serialize(p["navigationAppearance"]));style.Validate();NavigationStyle=style;}}catch{}}
  private void SavePreferences(){Directory.CreateDirectory(Data);File.WriteAllText(Path.Combine(Data,"preferences.json"),Json().Serialize(new{theme=Theme,navigationGap=NavigationGap,navigationAppearance=NavigationStyle,aiMode=AiMode}));RuntimeLog.Write("host","preferences.saved","theme="+Theme+" navigationGap="+NavigationGap+" aiMode="+AiMode);}
  internal void QueuePrompt(string text){pendingPrompt=text;LaunchChat();}
  private void SetAiMode(string mode){
   if(mode!="sidebar"&&mode!="window")throw new Exception("无效显示模式");
   AiMode=mode;SavePreferences();if(aiHandle==IntPtr.Zero)return;
   if(mode=="sidebar"){
    if(App.Documents.Count==0)throw new Exception("请先打开文档");long hwnd=WordWindows.Handle(App.ActiveWindow).ToInt64();
    if(aiPane!=null&&aiOwner!=hwnd){aiControl.Detach();aiPane.Delete();aiPane=null;}
    if(aiPane==null){aiPane=factory.CreateCTP("PagePilot.AiPane","PagePilot · AI 助手",App.ActiveWindow);aiPane.DockPosition=Office.MsoCTPDockPosition.msoCTPDockPositionRight;aiPane.Width=(int)(480*WordWindows.Dpi((IntPtr)hwnd));aiControl=(AiPane)aiPane.ContentControl;aiOwner=hwnd;}
    aiPane.Visible=true;aiControl.Attach(aiHandle);
   }else if(aiPane!=null){aiControl.Detach();aiPane.Visible=false;}
  }
  private object ApprovalState(){object current=App.Documents.Count==0?null:(object)App.ActiveDocument;if(!object.Equals(approvalDocument,current)){AutoApprove=false;}if(current==null)WordSnapshot.Reset();return new{automatic=AutoApprove,mode=AiMode,revision=++stateRevision};}
  private NamedPipeServerStream listener;
  private volatile bool stopping;
  private Process chat;private Stopwatch assistantStartup;internal readonly Dictionary<string,double> AssistantMetrics=new Dictionary<string,double>();
  internal static void Log(string message)=>RuntimeLog.Write("host","host.event",message);
  public void OnConnection(object app,ext_ConnectMode mode,object addin,ref Array custom){
   using(var timing=new Performance("addin.connect")){
   try{
   RuntimePaths.Reload();HostHealth.Reset(typeof(Connect).Assembly.Location,typeof(Connect).Assembly.GetName().Version.ToString());Log("OnConnection version="+typeof(Connect).Assembly.GetName().Version+" root="+Root+" bitness="+(Environment.Is64BitProcess?64:32)+" config="+RuntimePaths.ConfigFile);
   if(RuntimePaths.Warning!=null)RuntimeLog.Write("host","config.fallback",RuntimePaths.Warning,"error");
   Current=this;App=app;LoadPreferences();Dispatcher=new Control();var h=Dispatcher.Handle;
   ((dynamic)addin).Object=this;
   StartBridge();Log("Connected Word "+App.Version);Health((string)App.Version,true);
   }catch(Exception e){RuntimeLog.Write("host","connect.failed",e.ToString(),"error");throw;}
   }
  }
  public void OnDisconnection(ext_DisconnectMode mode,ref Array custom){Log("OnDisconnection mode="+mode);Shutdown();}
  public void OnBeginShutdown(ref Array custom){Log("OnBeginShutdown");Shutdown();}
  public void OnStartupComplete(ref Array custom){Log("OnStartupComplete");}
  public void OnAddInsUpdate(ref Array custom){}
  private void Shutdown(){WordSnapshot.Reset();responseDigest=null;HostHealth.Reset(typeof(Connect).Assembly.Location,typeof(Connect).Assembly.GetName().Version.ToString());stopping=true;aiControl?.Detach();try{if(settingsProcess!=null&&!settingsProcess.HasExited)settingsProcess.CloseMainWindow();}catch{}listener?.Dispose();listener=null;try{if(chat!=null&&!chat.HasExited)chat.CloseMainWindow();}catch{} Dispatcher?.Dispose();panes.Clear();documentIds.Clear();Current=null;Log("Shutdown completed");}
  public void CTPFactoryAvailable(Office.ICTPFactory value){factory=value;Log("CTPFactoryAvailable");}
  public string GetCustomUI(string ribbonId)=>@"<customUI xmlns='http://schemas.microsoft.com/office/2009/07/customui' onLoad='RibbonLoaded'><ribbon><tabs><tab id='PagePilot' label='PagePilot'><group id='ppTools' label='文档增强'><button id='ppAI' label='AI 助手' getImage='RibbonImage' size='large' onAction='OpenAI'/><button id='ppRegex' label='正则查找替换' getImage='RibbonImage' size='large' onAction='OpenRegex'/><button id='ppNav' label='自动导航' getImage='RibbonImage' size='large' onAction='OpenNavigation'/><button id='ppSettings' label='设置' getImage='RibbonImage' size='large' onAction='OpenSettings'/></group></tab></tabs></ribbon></customUI>";
  public void OpenAI(Office.IRibbonControl c){if(Dispatcher.InvokeRequired){Dispatcher.Invoke(new Action(()=>OpenAI(c)));return;}try{LaunchChat();}catch(Exception e){MessageBox.Show(e.Message,"PagePilot");}}
  public void LaunchAssistant(){OpenAI(null);}
  public void OpenRegex(Office.IRibbonControl c){ShowPane(0);}
  public void OpenNavigation(Office.IRibbonControl c){ShowPane(1);}
  public void OpenSettings(Office.IRibbonControl c){if(Dispatcher.InvokeRequired){Dispatcher.Invoke(new Action(()=>OpenSettings(c)));return;}try{settingsStartup=Stopwatch.StartNew();SettingsReadyMs=-1;if(settingsProcess!=null&&!settingsProcess.HasExited){if(settingsHandle!=IntPtr.Zero){Native.PostMessage(settingsHandle,0x8047,IntPtr.Zero,IntPtr.Zero);Log("PERF settings.warm ms="+settingsStartup.Elapsed.TotalMilliseconds.ToString("F3",System.Globalization.CultureInfo.InvariantCulture));}return;}SettingsReadyMs=-1;settingsHandle=IntPtr.Zero;settingsProcess=StartElectron("settings-entry.cjs");}catch(Exception e){MessageBox.Show(e.Message,"PagePilot");}}

  internal void SetNavigation(List<Heading> headings){var pane=panes[WordWindows.Handle(App.ActiveWindow).ToInt64()+":1"];((Pane)pane.ContentControl).SetOutline(headings);}
  public string GetMcpSession(){return Json().Serialize(new{pipe=PipeName,token=Token});}
  public void ShowPane(int page){if(Dispatcher.InvokeRequired){Dispatcher.Invoke(new Action(()=>ShowPane(page)));return;}try{
   if(page==2){OpenSettings(null);return;}
   Log("ShowPane "+page);
   if(App.Documents.Count==0)throw new InvalidOperationException("请先打开文档。");
   long hwnd=WordWindows.Handle(App.ActiveWindow).ToInt64();string key=hwnd+":"+page;
   foreach(var stale in panes.Keys.Where(k=>!WordWindows.IsWindow(new IntPtr(long.Parse(k.Split(':')[0])))).ToArray()){try{panes[stale].Delete();}catch{}panes.Remove(stale);}
   if(!panes.TryGetValue(key,out var pane)){
    if(factory==null)throw new InvalidOperationException("Word 尚未初始化任务窗格，请重新启动 Word。");
    pane=factory.CreateCTP("PagePilot.Pane",page==0?"PagePilot · 正则替换":"PagePilot · 自动导航",App.ActiveWindow);Log("Created pane");
    pane.DockPosition=Office.MsoCTPDockPosition.msoCTPDockPositionRight;pane.Width=(int)(370*WordWindows.Dpi((IntPtr)hwnd));panes[key]=pane;
    ((Pane)pane.ContentControl).Bind(this,App.ActiveDocument,page);Log("Bound pane");
   }
   pane.Visible=true;
   var content=(Pane)pane.ContentControl;
   Dispatcher.BeginInvoke(new Action(()=>{if(!content.IsDisposed)content.SelectPage(page);}));
  }catch(Exception e){Log(e.ToString());MessageBox.Show(e.Message,"PagePilot");}}
  internal void LaunchChat(){
   assistantStartup=Stopwatch.StartNew();Log("PERF assistant.request");
   if(chat!=null&&!chat.HasExited){pendingAI=true;if(AiMode=="sidebar")SetAiMode("sidebar");else if(aiHandle!=IntPtr.Zero){bool activated=Native.PostMessage(aiHandle,0x8047,IntPtr.Zero,IntPtr.Zero);Native.SetForegroundWindow(aiHandle);Log("PERF assistant.warm_dispatch ms="+assistantStartup.Elapsed.TotalMilliseconds.ToString("F3",System.Globalization.CultureInfo.InvariantCulture));pendingAI=!activated;}return;}
   try{App.StatusBar="PagePilot · 正在打开 AI 助手…";}catch{}
   AssistantMetrics.Clear();aiHandle=IntPtr.Zero;
   chat=StartElectron(null);
  }
  private Process StartElectron(string entryFile){
   string executable=Path.Combine(Root,"Browser","electron.exe"),entry=entryFile==null?Path.Combine(Root,"Chatbox"):Path.Combine(Root,"Chatbox",entryFile);
   if(!File.Exists(executable))throw new FileNotFoundException("Chatbox 运行组件缺失，请使用完整便携包。");
   var p=new ProcessStartInfo(executable,"\""+entry+"\""){UseShellExecute=false,WorkingDirectory=Root};
   p.EnvironmentVariables["PAGEPILOT_PIPE"]=PipeName;p.EnvironmentVariables["PAGEPILOT_TOKEN"]=Token;
   p.EnvironmentVariables["PAGEPILOT_ROOT"]=Root;p.EnvironmentVariables["PAGEPILOT_DATA"]=Data;p.EnvironmentVariables["PAGEPILOT_PROFILE"]=RuntimePaths.Current.ProfileDirectory;p.EnvironmentVariables["PAGEPILOT_LOGS"]=RuntimePaths.Current.LogDirectory;p.EnvironmentVariables["PAGEPILOT_LOG_LEVEL"]=RuntimePaths.Current.LogLevel;
   Log("Process start entry="+(entryFile??"Chatbox")+" profile="+RuntimePaths.Current.ProfileDirectory);return Process.Start(p);
  }
  private void StartBridge(){
   byte[] bytes=new byte[32];using(var rng=RandomNumberGenerator.Create())rng.GetBytes(bytes);Token=BitConverter.ToString(bytes).Replace("-","").ToLowerInvariant();
   PipeName="PagePilot-"+Guid.NewGuid().ToString("N");
   new Thread(()=>{while(!stopping){try{
    var security=new PipeSecurity();security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,PipeAccessRights.FullControl,AccessControlType.Allow));
    var pipe=new NamedPipeServerStream(PipeName,PipeDirection.InOut,10,PipeTransmissionMode.Byte,PipeOptions.Asynchronous,4096,4096,security);
    listener=pipe;pipe.WaitForConnection();ThreadPool.QueueUserWorkItem(_=>Serve(pipe));
   }catch{if(!stopping)Log("Named pipe stopped");break;}}}){IsBackground=true}.Start();
  }
  private void Serve(NamedPipeServerStream stream){using(stream){try{
   using(var reader=new StreamReader(stream,Encoding.UTF8,false,4096,true))using(var writer=new StreamWriter(stream,new UTF8Encoding(false),4096,true){AutoFlush=true}){
    var b=new StringBuilder();int ch;while((ch=reader.Read())!=-1&&ch!='\n'){if(b.Length>=8*1024*1024)throw new Exception("Request too large");b.Append((char)ch);}
    var req=Json().Deserialize<Dictionary<string,object>>(b.ToString());
    if(!req.TryGetValue("token",out var token)||!FixedEquals(Convert.ToString(token),Token))throw new Exception("Unauthorized");
    object result=null;Exception fault=null;string action=Convert.ToString(req["action"]);var watch=Stopwatch.StartNew();string logLevel=new[]{"ping","identity","binding","metric"}.Contains(action)?"debug":"info";if(action!="ping")RuntimeLog.Write("host","request.begin",action,logLevel);
    // Parse nested bridge payloads on the pipe worker. Never move a Word
    // object off its STA. The response writer also runs off that thread.
    if((action=="native"||action=="approve"&&req.ContainsKey("autoCheck"))&&req.TryGetValue("arguments",out var encoded)&&encoded is string json)
     req["arguments"]=Json().Deserialize<Dictionary<string,object>>(json);
    Task<string> pending=null;
    var queue=new WordTiming("host.queue");
    Dispatcher.Invoke(new Action(()=>{
     queue.Dispose();
     using var timing=new WordTiming("host.sta");
     bool outer=Serving;var outerDigest=responseDigest;
     try{Serving=true;responseDigest=null;result=Handle(req);pending=responseDigest;}catch(Exception e){fault=e;}
     finally{Serving=outer;responseDigest=outerDigest;}
    }));
    if(pending!=null)try{
     using var timing=new WordTiming("host.finishDigest");
     if(!pending.Wait(3000))Log("snapshot.receipt.pending");
    }catch(AggregateException){Log("snapshot.receipt.failed");}
    if(action!="ping"||fault!=null||watch.ElapsedMilliseconds>=1000)RuntimeLog.Write("host",fault==null?"request.completed":"request.failed",action+" ms="+watch.ElapsedMilliseconds+(fault==null?"":" type="+fault.GetType().FullName+" stack="+fault.StackTrace),fault==null?logLevel:"error");
    using(new WordTiming("host.reply"))writer.WriteLine(Json().Serialize(fault==null?new{result,error=(string)null}:new{result=(object)null,error=string.IsNullOrWhiteSpace(fault.Message)?fault.GetType().Name:fault.Message}));
   }
  }catch(Exception e){Log("Bridge: "+e.GetType().Name);}}}
  private static bool FixedEquals(string a,string b){if(a==null||b==null||a.Length!=b.Length)return false;int d=0;for(int i=0;i<a.Length;i++)d|=a[i]^b[i];return d==0;}
  internal object Handle(Dictionary<string,object> req){
   string action=Convert.ToString(req["action"]);
   if(action=="settings_ready"){settingsHandle=new IntPtr(Convert.ToInt64(req["handle"]));SettingsReadyMs=settingsStartup?.Elapsed.TotalMilliseconds??-1;Log("PERF settings.ready ms="+SettingsReadyMs.ToString("F3",System.Globalization.CultureInfo.InvariantCulture));return new{ready=true};}
   if(action=="metric"){string stage=Convert.ToString(req["stage"]);if(!new[]{"window_created","window_visible","input_ready","mcp_ready"}.Contains(stage))throw new Exception("无效计时阶段");double elapsed=assistantStartup?.Elapsed.TotalMilliseconds??-1;AssistantMetrics[stage]=elapsed;Log("PERF assistant."+stage+" ms="+elapsed.ToString("F3",System.Globalization.CultureInfo.InvariantCulture));return new{recorded=true};}
   if(action=="context")return ReadContext(req.ContainsKey("start")?Convert.ToInt32(req["start"]):1,
     req.ContainsKey("count")?Convert.ToInt32(req["count"]):80,req.ContainsKey("offset")?Convert.ToInt32(req["offset"]):0,
     req.ContainsKey("max_chars")?Convert.ToInt32(req["max_chars"]):12000,req.ContainsKey("expected_revision")?Convert.ToString(req["expected_revision"]):"");
   if(action=="fingerprint")return Fingerprint(req.TryGetValue("guardedTool",out var writer)?writer as string:null);
   if(action=="identity")return Identity();
   if(action=="binding")return App.Documents.Count==0?new{document=(object)null}:new{document=(object)new{path=(string)App.ActiveDocument.FullName}};
   if(action=="window_handle"){string target=req.ContainsKey("document")?Convert.ToString(req["document"]):null;if(target!=null&&!string.Equals(target,(string)App.ActiveDocument.FullName,StringComparison.OrdinalIgnoreCase))throw new Exception("活动文档已变化");return new{hwnd=WordWindows.Handle(App.ActiveWindow).ToInt64(),processId=Process.GetCurrentProcess().Id};}
   if(action=="approve"){
    string name=Convert.ToString(req["name"]),args=Convert.ToString(req["arguments"]);
    ApprovalState();
    bool automatic=AutoApprove;
    if(req.TryGetValue("automaticDocument",out object expected)&&
       (!automatic||!Equals(expected,DocumentId((object)App.ActiveDocument))))
     return new{approved=false,changed=true};
    if(req.TryGetValue("autoCheck",out object check)){
     if(!automatic||!req.ContainsKey("automaticDocument")||!Guarded(name)||
        !(check is Dictionary<string,object> snap)||!MatchesApproval(snap)||
        !snap.TryGetValue("hash",out var hash)||!(hash is string))return new{approved=false,changed=true};
     var input=Payload(req);
     bool edit=name=="pagepilot_object_edit",create=name=="pagepilot_object_create";
     if(input.TryGetValue("document",out var path)&&!Equals(path,snap["path"]))return new{approved=false,changed=true};
     input["document"]=snap["path"];
     input["tool"]=name;
     if(edit)input["previewHash"]=hash;
     var preview=NativeTools.Execute(this,edit||create?name+"_check":"compose_check",input);
     string status=Convert.ToString(preview.GetType().GetProperty("status")?.GetValue(preview));
     if(status!="ready")return new{approved=false,preview};
     if(!MatchesApproval(snap))return new{approved=false,changed=true};
    }
    Log("approval.request "+name+" mode="+(automatic?"automatic":"manual"));
    bool allowed=automatic||Approval(name,args);
    Log("Tool "+name+" "+(allowed?"approved":"denied"));
    return new{approved=allowed,guardedApply=allowed&&automatic&&req.ContainsKey("automaticDocument")};
   }
   if(action=="ping"){
    bool forAI=req.ContainsKey("role")&&Convert.ToString(req["role"])=="ai";bool activate=forAI&&pendingAI,provider=forAI&&pendingProvider;string prompt=forAI?pendingPrompt:null;
    if(forAI){pendingAI=false;pendingProvider=false;pendingPrompt=null;}
    return new{version=typeof(Connect).Assembly.GetName().Version.ToString(3),activate,provider,prompt,state=ApprovalState()};
   }
   if(action=="ai_ready"){try{App.StatusBar=false;}catch{}aiHandle=new IntPtr(Convert.ToInt64(req["handle"]));SetAiMode(AiMode);return ApprovalState();}
   if(action=="ai_mode"){SetAiMode(Convert.ToString(req["mode"]));return ApprovalState();}
   if(action=="ai_approval"){
    bool enabled=Convert.ToBoolean(req["enabled"]);ApprovalState();
    if(enabled&&!AutoApprove){if(App.Documents.Count==0)throw new Exception("请先打开文档");
     if(approvalPending)return ApprovalState();
     object requested=App.ActiveDocument;
     approvalPending=true;try{if(!ConfirmAutomatic())return ApprovalState();}finally{approvalPending=false;}
     if(App.Documents.Count==0||!Equals(requested,(object)App.ActiveDocument))return ApprovalState();
     approvalDocument=requested;
    }AutoApprove=enabled;return ApprovalState();
   }
   if(action=="settings_provider"){pendingProvider=true;LaunchChat();return new{opened=true};}
   if(action=="settings_read")return new{theme=Theme,navigationGap=NavigationGap,navigationAppearance=NavigationStyle,aiMode=AiMode,headingRules=ReadRulesText()};
   if(action=="settings_write"){
    string rules=Convert.ToString(req["headingRules"]),mode=Convert.ToString(req["aiMode"]);Pane.ParseRules(rules);
    int theme=Convert.ToInt32(req["theme"]),gap=Convert.ToInt32(req["navigationGap"]);if(theme<0||theme>2||gap<0||gap>160||(mode!="window"&&mode!="sidebar"))throw new Exception("设置值超出范围");
    if(req.ContainsKey("navigationAppearance")){var style=Json().Deserialize<NavigationAppearance>(Json().Serialize(req["navigationAppearance"]));style.Validate();NavigationStyle=style;NavigationStyleVersion++;}
     Directory.CreateDirectory(Data);File.WriteAllText(Path.Combine(Data,"heading-rules.txt"),rules);Theme=theme;NavigationGap=gap;SetAiMode(mode);ribbon?.Invalidate();return new{saved=true};
   }
   if(action=="capabilities"){
    ApprovalState();
    return new{automaticApproval=AutoApprove,wordVersion=(string)App.Version,majorVersion=(int)double.Parse((string)App.Version,System.Globalization.CultureInfo.InvariantCulture),documentOpen=App.Documents.Count>0,compatibilityMode=App.Documents.Count>0?(int)App.ActiveDocument.CompatibilityMode:0,officeBitness=Environment.Is64BitProcess?64:32,tracking=App.Documents.Count>0&&(bool)App.ActiveDocument.TrackRevisions,readOnly=App.Documents.Count>0&&(bool)App.ActiveDocument.ReadOnly,protectedDocument=App.Documents.Count>0?(int)App.ActiveDocument.ProtectionType!=-1:false};
   }
   if(action=="save_approved")return SaveApproved((Dictionary<string,object>)req["snapshot"],Convert.ToString(req["saveAs"]));
   if(action=="checkpoint"){
    if(App.Documents.Count==0 || Convert.ToString(req["document"])!=(string)App.ActiveDocument.FullName)throw new Exception("活动文档已变化。");
    NativeTools.Backup(App.ActiveDocument);return new{saved=true};
   }
   if(action=="export_pdf"){
    string path=Path.GetFullPath(Convert.ToString(req["filename"])),output=Path.GetFullPath(Convert.ToString(req["output"]));
    dynamic target=null;bool opened=false;
    foreach(dynamic d in App.Documents)if(string.Equals((string)d.FullName,path,StringComparison.OrdinalIgnoreCase)){target=d;break;}
    try{if(target==null){target=App.Documents.Open(path,ReadOnly:true,Visible:false);opened=true;}target.ExportAsFixedFormat(output,17);return new{success=true,path=output};}
    finally{if(opened&&target!=null)target.Close(0);}
   }
   if(action=="native"){return NativeTools.Execute(this,Convert.ToString(req["name"]),Payload(req));}
   throw new Exception("Unknown action");
  }
  internal static string ReadRulesText(){string file=Path.Combine(Data,"heading-rules.txt");return File.Exists(file)?File.ReadAllText(file):"";}
  // Stay on the approving Word STA. A process-wide COM lookup can select a
  // different instance, and Save may return normally after a canceled prompt.
  private object SaveApproved(Dictionary<string,object> snapshot,string target){
   object Reject(string code)=>new{status="not_applied",code};
   if(!MatchesApproval(snapshot))return Reject("CHANGED");
   dynamic doc=App.ActiveDocument;
   string path=doc.FullName;
   if(!Equals(snapshot["path"],path)||!Equals(snapshot["tracking"],(bool)doc.TrackRevisions))return Reject("CHANGED");
   bool copy=!string.IsNullOrEmpty(target);
   bool pdf=copy&&Path.GetExtension(target).Equals(".pdf",StringComparison.OrdinalIgnoreCase);
   var formats=new Dictionary<string,int>(StringComparer.OrdinalIgnoreCase){
    {".docx",16},{".docm",13},{".doc",0},{".rtf",6},{".txt",2},{".pdf",17}};
   int format=0;
   if(copy){
    if(!Path.IsPathRooted(target)||!Directory.Exists(Path.GetDirectoryName(target))||
       !formats.TryGetValue(Path.GetExtension(target),out format))return Reject("FILE_INVALID");
    if(File.Exists(target)||Directory.Exists(target))return Reject("FILE_EXISTS");
   }else{
    if(string.IsNullOrEmpty((string)doc.Path))return Reject("SAVE_PATH");
    if((bool)doc.ReadOnly)return Reject("PROTECTED");
   }
   string raw=ObjectTools.FlatOpc((object)doc);
   if(!Equals(snapshot["hash"],WordSnapshot.Digest((object)doc,raw))||!MatchesApproval(snapshot))return Reject("CHANGED");
   string backup=NativeTools.BackupSnapshot((object)doc,raw);
   if(copy&&(File.Exists(target)||Directory.Exists(target)))return Reject("FILE_EXISTS");
   if(pdf)doc.ExportAsFixedFormat(target,17);
   else if(copy)doc.SaveAs2(target,FileFormat:format,AddToRecentFiles:false);
   else doc.Save();
   string actual=doc.FullName;
   string expected=copy?target:path;
   bool remote=Uri.TryCreate(expected,UriKind.Absolute,out var uri)&&!uri.IsFile;
   bool written=remote||File.Exists(expected)&&new FileInfo(expected).Length>0;
   if(!written||!MatchesWindow(snapshot)||!string.Equals(actual,pdf?path:expected,StringComparison.OrdinalIgnoreCase)||
      (!pdf&&!(bool)doc.Saved))return new{status="recovery_required",backup};
   return new{status=pdf?"exported":"saved",success=true,verified=true,saved=!pdf,document=(string)doc.Name,
              id=DocumentId((object)doc),path=actual,saved_as=copy?target:null,backup};
  }
  // Keep the RCW alive while its document is open. A path or a window is
  // not a document identity: a window can change and a path can be reopened.
  private readonly Dictionary<object,string> documentIds=new Dictionary<object,string>();
  private string DocumentId(object document){
   if(approvalDocument!=null&&!object.Equals(approvalDocument,document))AutoApprove=false;
   if(documentIds.TryGetValue(document,out string id))return id;
   // Prune on first observation of a new document, never on a normal read.
   // A busy Word collection must not evict live identities mid-enumeration.
   if(documentIds.Count!=0){
    try{
     dynamic docs=App.Documents;
     int count=(int)docs.Count;
     var open=new HashSet<object>{document};
     for(int i=1;i<=count;i++)open.Add((object)docs[i]);
     foreach(var key in documentIds.Keys.Where(k=>!open.Contains(k)).ToArray())documentIds.Remove(key);
    }catch(COMException){}
   }
   return documentIds[document]=Guid.NewGuid().ToString("N");
  }
  static Dictionary<string,object> Payload(Dictionary<string,object> req)=>
   req["arguments"] as Dictionary<string,object>??Json().Deserialize<Dictionary<string,object>>(Convert.ToString(req["arguments"]));
  static bool Guarded(string tool)=>tool=="pagepilot_object_edit"||tool=="pagepilot_object_create"||
   tool=="word_live_format_text"||tool=="word_live_insert_paragraphs"||tool=="word_live_add_table"||tool=="word_live_format_table"||
   tool=="pagepilot_table_layout"||tool=="pagepilot_text_layout"||tool=="pagepilot_export_pdf";
  internal bool Serving;
  Task<string> responseDigest;
  internal void Observed(Task<string> value){responseDigest=value;}
  private object Fingerprint(string tool){
   if(App.Documents.Count==0){documentIds.Clear();WordSnapshot.Reset();AutoApprove=false;return new{document=(object)null};}
   dynamic d=App.ActiveDocument;string fingerprintId=DocumentId((object)d);
   string path=(string)d.FullName;bool tracking=d.TrackRevisions;long window=WordWindows.Handle(App.ActiveWindow).ToInt64();
   bool autoCheck=AutoApprove&&Guarded(tool)&&Equals(approvalDocument,(object)d);
   // Word can finish pagination or update metadata after a write. Cache
   // digest work for identical blocks, never the expected document itself.
   string hash=ObjectTools.Hash((object)d);
   return new{automatic=AutoApprove,autoCheck,document=new{path,id=fingerprintId,hash,tracking,window,selection=new{story=(int)App.Selection.StoryType,start=(int)App.Selection.Start,end=(int)App.Selection.End}}};
  }
  internal object Context(int start=1,int count=10000)=>ReadContext(start,count,0,int.MaxValue,"");
  internal object ReadContext(int start,int count,int offset,int maxChars,string expectedRevision){
   if(App.Documents.Count==0){documentIds.Clear();WordSnapshot.Reset();AutoApprove=false;return new{document=(object)null};}
   dynamic d=App.ActiveDocument;var paragraphs=new List<object>();
   if(start<1||count<1||count>10000||offset<0||maxChars<128||(maxChars>60000&&maxChars!=int.MaxValue))
     throw new Exception("start 从 1 开始，count 为 1–10000，offset 从 0 开始，max_chars 为 128–60000。");
   dynamic contents=d.Paragraphs;int total=(int)contents.Count;
   string revision;
   using(new WordTiming("context.revision"))revision=TextRevision(d,total);
   if(!string.IsNullOrEmpty(expectedRevision)&&!string.Equals(expectedRevision,revision,StringComparison.Ordinal))
     throw new Exception("Word 正文版本已变化。请重新读取第一页并核对已完成内容，不能接续旧游标。");
   if(start>total+1||(start>total&&offset!=0))throw new Exception("段落游标超出正文范围。");
   int i=start,remaining=maxChars;
   using(new WordTiming("context.page"))
   while(i<=total&&paragraphs.Count<count&&remaining>0){
     dynamic p=contents[i],r=p.Range;string text=(string)r.Text??"";
     if(offset>text.Length||(offset<text.Length&&char.IsLowSurrogate(text[offset])))throw new Exception("段内游标不匹配，请使用返回的 nextOffset。");
     int take=Math.Min(remaining,text.Length-offset);
     if(take>0&&offset+take<text.Length&&char.IsHighSurrogate(text[offset+take-1]))take--;
     if(take==0&&offset<text.Length)break;
     int next=offset+take;
     paragraphs.Add(new{index=i,start=(int)r.Start,end=(int)r.End,text=text.Substring(offset,take),level=(int)p.OutlineLevel,
       textOffset=offset,textLength=text.Length,partial=offset>0||next<text.Length});
     remaining-=take;
     if(next<text.Length){offset=next;break;}
     i++;offset=0;
   }
   return new{document=new{name=(string)d.Name,path=(string)d.FullName,saved=(bool)d.Saved,revision,paragraphs,selection=new{story=(int)App.Selection.StoryType,start=(int)App.Selection.Start,end=(int)App.Selection.End},totalParagraphs=total,nextStart=i,nextOffset=offset,truncated=i<=total}};
  }
  // Text cursors and exact replacements use the same live-document version.
  // Object edits and approval also check the full structure fingerprint.
  internal static string BodyText(dynamic doc){
   dynamic content=doc.Content;
   const int Block=196608;
   int end=content.End;
   if(end<=Block||(int)content.Start!=0)return (string)content.Text;
   try{
    if((int)content.Fields.Count==0&&(int)content.Revisions.Count==0&&(int)content.Tables.Count==0&&
       (int)content.ContentControls.Count==0&&(int)content.InlineShapes.Count==0&&
       (int)content.Footnotes.Count==0&&(int)content.Endnotes.Count==0){
     var text=new StringBuilder(end);
     for(int i=0;i<end;){
      int next=i+Math.Min(Block,end-i);
      string piece=doc.Range(i,next).Text;
      // Hidden runs and surrogate boundaries can make Word character
      // positions differ from the returned string.
      if(piece==null||piece.Length!=next-i||char.IsHighSurrogate(piece[piece.Length-1])||
         char.IsLowSurrogate(piece[0]))return (string)content.Text;
      text.Append(piece);
      i=next;
     }
     if((int)content.End==end)return text.ToString();
    }
   }catch(COMException){}
   return (string)content.Text;
  }
  internal string TextRevision(dynamic d,int total){
   string fingerprintId=DocumentId((object)d);
   using(var sha=SHA256.Create())return BitConverter.ToString(sha.ComputeHash(Encoding.Unicode.GetBytes(
      fingerprintId+"\n"+total+"\n"+BodyText((object)d)))).Replace("-","").Substring(0,24);
  }
  internal bool MatchesWindow(Dictionary<string,object> snapshot){
   return snapshot.TryGetValue("id",out object id)&&(int)App.Documents.Count>0&&Equals(id,DocumentId((object)App.ActiveDocument))&&
     snapshot.TryGetValue("window",out object window)&&Convert.ToInt64(window)==WordWindows.Handle(App.ActiveWindow).ToInt64();
  }
  internal bool MatchesApproval(Dictionary<string,object> snapshot){
   if(!MatchesWindow(snapshot))return false;
   if(!snapshot.TryGetValue("automaticGuard",out var guard))return true;
   // A single live digest in Mutate covers the post-approval comparison
   // and backup. Also recheck all non-selection fields of the grant.
   dynamic doc=App.ActiveDocument;
   return Equals(guard,true)&&AutoApprove&&Equals(approvalDocument,(object)doc)&&
    snapshot.TryGetValue("path",out var path)&&Equals(path,(string)doc.FullName)&&
    snapshot.TryGetValue("tracking",out var tracking)&&Equals(tracking,(bool)doc.TrackRevisions);
  }
  internal object ReadSelection(int maxChars){
   // Selection.Text may expose the following character at a caret.
   // Block/column and drawing selections can cover unrelated text.
   dynamic selection=App.ActiveWindow.Selection;
   int type=(int)selection.Type,story=(int)selection.StoryType;
   int start=(int)selection.Start,end=(int)selection.End;
   if(maxChars<1||maxChars>16000)throw new ArgumentOutOfRangeException("max_chars");
   bool collapsed=type==1||start==end;
   string text="";
   if(type==2&&!collapsed){
    dynamic r=selection.Range.Duplicate;
    r.TextRetrievalMode.IncludeHiddenText=false;r.TextRetrievalMode.IncludeFieldCodes=false;
    text=(string)r.Text??"";
   }
   int n=Math.Min(text.Length,maxChars);
   if(n>0&&char.IsHighSurrogate(text[n-1]))n--;
   return new{type,story,start,end,collapsed,ordinaryText=type==2&&!collapsed,
    text=text.Substring(0,n),truncated=n<text.Length,visibleLength=text.Length};
  }
  internal object Identity(){
   if(App.Documents.Count==0){documentIds.Clear();WordSnapshot.Reset();AutoApprove=false;return new{document=(object)null};}
   dynamic d=App.ActiveDocument;
   string fingerprintId=DocumentId((object)d);
   return new{document=new{name=(string)d.Name,path=(string)d.FullName,saved=(bool)d.Saved,id=fingerprintId}};
  }
  private Win32Owner ApprovalOwner(){
   // The separate assistant window can cover Word. Keep the prompt
   // modal to its visible owner without making it globally topmost.
   if(AiMode=="window"&&aiHandle!=IntPtr.Zero&&Native.IsWindowVisible(aiHandle)&&!Native.IsIconic(aiHandle))
    return new Win32Owner(aiHandle);
   return new Win32Owner(WordWindows.Handle(App.ActiveWindow));
  }
  private bool ConfirmAutomatic(){float dpi=WordWindows.Dpi(WordWindows.Handle(App.ActiveWindow));using(var form=new Form{Text="PagePilot · 确认自动批准",Width=(int)(560*dpi),Height=(int)(290*dpi),Font=new System.Drawing.Font("Microsoft YaHei UI",10),StartPosition=FormStartPosition.CenterParent,FormBorderStyle=FormBorderStyle.FixedDialog,MaximizeBox=false,MinimizeBox=false}){
   form.Controls.Add(new Label{Dock=DockStyle.Fill,Padding=new Padding((int)(24*dpi)),Text="启用后，AI 可直接编辑文档、保存文件、合并多个文档到新文件，无需逐项批准。\n\n仅在本次 Word 会话中当前文档处于活动状态时有效。切换文档或重启会恢复手动批准。\n\n确认启用自动批准？"});
   var bar=new FlowLayoutPanel{Dock=DockStyle.Bottom,Height=(int)(56*dpi),Padding=new Padding((int)(8*dpi)),FlowDirection=FlowDirection.RightToLeft};
   var yes=new Button{Text="启用自动批准",DialogResult=DialogResult.Yes,Width=(int)(140*dpi),Height=(int)(32*dpi)};var no=new Button{Text="保持手动",DialogResult=DialogResult.No,Width=(int)(110*dpi),Height=(int)(32*dpi)};bar.Controls.Add(yes);bar.Controls.Add(no);form.Controls.Add(bar);form.AcceptButton=no;form.CancelButton=no;form.Shown+=(s,e)=>{
    var area=Screen.FromHandle(WordWindows.Handle(App.ActiveWindow)).WorkingArea;
    form.Left=area.Left+Math.Max(0,(area.Width-form.Width)/2);
    form.Top=area.Top+Math.Max(0,(area.Height-form.Height)/2);
    form.BringToFront();Native.SetForegroundWindow(form.Handle);no.Focus();
   };
   return form.ShowDialog(ApprovalOwner())==DialogResult.Yes;
  }}
  private static string ApprovalText(string name,string args){
   if(name=="pagepilot_remove_header_lines"){
    var request=Json().Deserialize<Dictionary<string,object>>(args);
    var changes=(System.Collections.ArrayList)request["targets"];
    var area=Equals(request["area"],"footer")?"页脚":"页眉";
    var text=new StringBuilder().AppendLine("移除"+area+"段落边框 · "+changes.Count+" 处").AppendLine((string)request["document"]).AppendLine();
    foreach(Dictionary<string,object> item in changes){
     string sections=Equals(item["section"],item["through"])?"第 "+item["section"]+" 节":"第 "+item["section"]+"–"+item["through"]+" 节（已链接）";
     string variant=new[]{"","常规 / 奇数页","首页","偶数页"}[(int)item["type"]];
     text.AppendLine(sections+"    "+variant+"    第 "+item["paragraph"]+" 段    "+(Equals(item["edge"],"bottom")?"下边框":"上边框"));
    }
    return text.ToString();
   }
   if(name=="pagepilot_replace_batch"){
    var request=Json().Deserialize<Dictionary<string,object>>(args);
    var changes=(System.Collections.ArrayList)request["replacements"];
    var text=new StringBuilder().AppendLine("替换正文 · "+changes.Count+" 处").AppendLine((string)request["document"]).AppendLine();
    foreach(Dictionary<string,object> item in changes)
      text.AppendLine("第 "+item["paragraph"]+" 段    "+Json().Serialize(item["old"])+"  →  "+Json().Serialize(item["new"]));
    return text.ToString();
   }
   return name+Environment.NewLine+args;
  }
  internal bool Approval(string name,string args){float dpi=WordWindows.Dpi(WordWindows.Handle(App.ActiveWindow));using(var form=new Form{Text="PagePilot · 批准文档操作",Width=(int)(640*dpi),Height=(int)(480*dpi),Font=new System.Drawing.Font("Microsoft YaHei UI",9),StartPosition=FormStartPosition.CenterParent}){
   var details=new TextBox{Dock=DockStyle.Fill,Multiline=true,ReadOnly=true,ScrollBars=ScrollBars.Both,Text=ApprovalText(name,args),BorderStyle=BorderStyle.None};var body=new Panel{Dock=DockStyle.Fill,Padding=new Padding((int)(16*dpi))};body.Controls.Add(details);form.Controls.Add(body);
   var bar=new FlowLayoutPanel{Dock=DockStyle.Bottom,Height=(int)(46*dpi),FlowDirection=FlowDirection.RightToLeft};
   var yes=new Button{Text="批准此次操作",Width=(int)(140*dpi),Height=(int)(32*dpi),DialogResult=DialogResult.OK};var no=new Button{Text="拒绝",Width=(int)(90*dpi),Height=(int)(32*dpi),DialogResult=DialogResult.Cancel};bar.Controls.Add(yes);bar.Controls.Add(no);form.Controls.Add(bar);form.CancelButton=no;form.Shown+=(s,e)=>{Native.SetForegroundWindow(form.Handle);details.SelectionStart=0;details.SelectionLength=0;no.Focus();};
   return form.ShowDialog(ApprovalOwner())==DialogResult.OK;
  }}
 }
 internal static class Native{
  [DllImport("user32.dll")]internal static extern bool PostMessage(IntPtr h,uint message,IntPtr w,IntPtr l);
  [DllImport("user32.dll")]internal static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")]internal static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")]internal static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")]internal static extern bool ShowWindow(IntPtr h,int command);
  [DllImport("user32.dll")]private static extern uint GetDpiForWindow(IntPtr h);
  internal static float Dpi(IntPtr h){try{return Math.Max(1,GetDpiForWindow(h)/96f);}catch{return 1;}}
 }
}
