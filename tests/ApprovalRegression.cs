using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using PagePilot;
using F=System.Windows.Forms;
class ApprovalRegression{
 static BindingFlags flags=BindingFlags.Instance|BindingFlags.NonPublic|BindingFlags.Public;
 static bool Automatic(object o)=>(bool)o.GetType().GetProperty("automatic").GetValue(o);
 static IEnumerable<F.Control> Children(F.Control c){foreach(F.Control child in c.Controls){yield return child;foreach(var next in Children(child))yield return next;}}
 [STAThread]static void Main(){var runner=new F.Form();runner.Shown+=(s,e)=>{dynamic app=null,doc=null;try{
 app=Activator.CreateInstance(Type.GetTypeFromProgID("Word.Application"));app.Visible=false;doc=app.Documents.Add();
 var host=new Connect();typeof(Connect).GetField("App",flags).SetValue(host,app);var handle=typeof(Connect).GetMethod("Handle",flags);
 var request=new Dictionary<string,object>{{"action","ai_approval"},{"enabled",true}};
 bool accept=false;int reentered=0;
 var timer=new F.Timer{Interval=100};timer.Tick+=(ts,te)=>{var modal=F.Application.OpenForms.Cast<F.Form>().FirstOrDefault(f=>f.Text.Contains("确认自动批准"));if(modal==null)return;
 if(!accept){var nested=handle.Invoke(host,new object[]{request});if(Automatic(nested))throw new Exception("Reentry enabled approval");reentered++;modal.Close();}
 else ((F.Button)Children(modal).First(c=>c is F.Button&&c.Text=="启用自动批准")).PerformClick();};
 timer.Start();var result=handle.Invoke(host,new object[]{request});if(Automatic(result)||reentered!=1)throw new Exception("Cancel or reentry failed");Console.WriteLine("PASS cancel and confirmation reentry");
 accept=true;result=handle.Invoke(host,new object[]{request});if(!Automatic(result))throw new Exception("Enable failed");Console.WriteLine("PASS explicit enable");timer.Stop();timer.Dispose();
 object Ask(Dictionary<string,object> args)=>handle.Invoke(host,new object[]{args});
 object Field(object value,string key)=>value.GetType().GetProperty(key).GetValue(value);
 var snapshot=Ask(new Dictionary<string,object>{{"action","fingerprint"}});
 var merge=new Dictionary<string,object>{{"action","approve"},{"name","merge_documents"},{"arguments","{}"},{"automaticDocument",Field(Field(snapshot,"document"),"id")}};
 if(!(bool)Field(Ask(merge),"approved"))throw new Exception("Merge grant ignored");
 Console.WriteLine("PASS automatic merge, no second confirmation");
 dynamic json=typeof(Connect).GetMethod("Json",BindingFlags.Static|BindingFlags.NonPublic).Invoke(null,null);
 Dictionary<string,object> Guard(){
  var original=Field(Ask(new Dictionary<string,object>{{"action","fingerprint"}}),"document");
  var snap=(Dictionary<string,object>)json.DeserializeObject(json.Serialize(original));
  snap["automaticGuard"]=true;return snap;
 }
 void Reject(Dictionary<string,object> snap){
  string before=(string)doc.Content.Text;
  string payload=json.Serialize(new{tool="word_live_insert_paragraphs",document=(string)doc.FullName,
   request=Guid.NewGuid().ToString("N"),snapshot=snap,position="end",paragraphs=new[]{"must not be inserted"}});
  var answer=Ask(new Dictionary<string,object>{{"action","native"},{"name","compose_apply"},{"arguments",payload}});
  var resultFields=(Dictionary<string,object>)json.DeserializeObject(json.Serialize(answer));
  if(!resultFields.TryGetValue("code",out var code)||!Equals(code,"CHANGED")||before!=(string)doc.Content.Text)
   throw new Exception("Stale approval accepted "+json.Serialize(answer));
 }
 var grant=Guard();
 var confirm=new Dictionary<string,object>{{"action","approve"},{"name","word_live_insert_paragraphs"},{"arguments","{}"},{"automaticDocument",grant["id"]}};
 if(!(bool)Field(Ask(confirm),"guardedApply"))throw new Exception("Missing apply guard");
 doc.Content.Text="user edit";Reject(grant);
 grant=Guard();doc.TrackRevisions=true;Reject(grant);doc.TrackRevisions=false;
 grant=Guard();grant["window"]=-1;Reject(grant);
 grant=Guard();grant["path"]="other.docx";Reject(grant);
 grant=Guard();doc.Content.Font.Bold=1;Reject(grant);
 string inspect=json.Serialize(new{document=(string)doc.FullName,kind="paragraph",start=1,count=1});
 grant=Guard();
 Ask(new Dictionary<string,object>{{"action","native"},{"name","pagepilot_objects"},{"arguments",inspect}});
 doc.Range(0,4).Text="peer";
 var fresh=Ask(new Dictionary<string,object>{{"action","fingerprint"},{"guardedTool","word_live_insert_paragraphs"}});
 var live=(Dictionary<string,object>)json.DeserializeObject(json.Serialize(Field(fresh,"document")));
 if(Equals(live["hash"],grant["hash"])||!Equals(live["hash"],Guard()["hash"])||!(bool)Field(fresh,"autoCheck"))
  throw new Exception("Preflight did not see the current document");
 var combined=new Dictionary<string,object>(confirm);
 combined["arguments"]=json.Serialize(new{document=(string)doc.FullName,position="end",paragraphs=new[]{"must not be inserted"}});
 combined["autoCheck"]=live;
 if(!(bool)Field(Ask(combined),"guardedApply"))throw new Exception("Guarded preview failed");
 live["automaticGuard"]=true;
 doc.Range(0,4).Text="late";
 Reject(live);
 if(Equals(live["hash"],Guard()["hash"]))throw new Exception("Stale fingerprint retained");
 Console.WriteLine("PASS live preflight sees same-length edits and rejects further changes after preview");
 grant=Guard();
 Console.WriteLine("PASS automatic apply rejects new content, formatting, tracking, window or path");
 dynamic other=app.Documents.Add();
 if(!(bool)Field(Ask(merge),"changed"))throw new Exception("Merge grant leaked");
 result=typeof(Connect).GetMethod("ApprovalState",flags).Invoke(host,null);if(Automatic(result))throw new Exception("Document isolation failed");other.Close(0);result=typeof(Connect).GetMethod("ApprovalState",flags).Invoke(host,null);if(Automatic(result))throw new Exception("Approval carried back");Reject(grant);Console.WriteLine("PASS document identity reset and revoked grant rejected");
 }catch(Exception ex){Console.WriteLine(ex);Environment.ExitCode=1;}finally{if(doc!=null)doc.Close(0);if(app!=null)app.Quit();runner.Close();}};F.Application.Run(runner);}
}
