// Run against only the synthetic files captured by WordCorrections.
using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Security.Cryptography;
using System.Threading.Tasks;

class SnapshotRegression {
 const BindingFlags Flags=BindingFlags.Public|BindingFlags.NonPublic|BindingFlags.Static;
 static int checks;
 [STAThread] static void Main(string[] args) {
  Environment.SetEnvironmentVariable("PAGEPILOT_SNAPSHOT_VERIFY","1");
  var assembly=Assembly.LoadFrom(Path.GetFullPath("dist/PagePilot.dll"));
  var snapshot=assembly.GetType("PagePilot.WordSnapshot");
  var objects=assembly.GetType("PagePilot.ObjectTools");
  var canonical=objects.GetMethod("Canonical",Flags);
  var digest=snapshot.GetMethod("Digest",Flags);
  var post=snapshot.GetMethod("Post",Flags);
  var legacy=args[0]=="-"?null:Assembly.LoadFile(Path.GetFullPath(args[0])).GetType("PagePilot.ObjectTools").GetMethod("Digest",Flags);
  if(args[0]!="-"&&legacy==null)throw new Exception("Missing baseline");
  string Check(object owner,string raw,bool worker=false) {
   string expected;
   if(legacy!=null)expected=(string)legacy.Invoke(null,new object[]{raw});
   else using(var sha=SHA256.Create())expected=Convert.ToBase64String(sha.ComputeHash(Encoding.UTF8.GetBytes((string)canonical.Invoke(null,new object[]{raw}))));
   var input=new object[]{owner,raw};
   string value=worker?((Task<string>)post.Invoke(null,input)).GetAwaiter().GetResult():(string)digest.Invoke(null,input);
   if(expected!=value)throw new Exception("Digest mismatch "+checks);
   checks++;return value;
  }
  string[] Backups(string log){
   string folder=File.ReadLines(log).Single(v=>v.StartsWith("QA ")).Substring(3).Trim();
   return Directory.GetFiles(Path.Combine(folder,"DataDirectory"),"*.docx.xml",SearchOption.AllDirectories).OrderBy(f=>f).ToArray();
  }
  var first=new object();var second=new object();
  const string open="<w:p xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">";
  const string run="<w:r><w:rPr><w:b/></w:rPr><w:t>";
  const string end="</w:t></w:r>";
  string sample=open+run+"(账面-核定)"+end+"</w:p>";
  string split=open+run+"(账面"+end+run+"-"+end+run+"核定)"+end+"</w:p>";
  var value=Check(first,sample);
  if(value!=Check(first,split,true))throw new Exception("Word proofing split");
  foreach(var changed in new[]{split.Replace("账面","帐面"),split.Replace("<w:b/>","<w:i/>"),
      split.Replace(end+run,end+"<w:bookmarkStart w:id=\"1\"/>"+run),split.Replace("-"+end,"-"+end+"<w:r><w:br/></w:r>"),
      split.Replace(run+"-",run.Replace("<w:b/>","<w:i/>")+"-"),split.Replace(run+"-",run+" -")})
   if(value==Check(first,changed))throw new Exception("Lost text, formatting or structural change");
  Console.WriteLine("PASS equivalent proofing split, changed text, spacing, styles, bookmark and break");
  string settings=open.Replace("<w:p ","<w:settings ")+"<w:compat/></w:settings>";
  if(Check(first,settings)!=Check(first,settings.Replace("<w:compat/>","<w:zoom w:percent=\"150\"/><w:compat/>"))||
     Check(first,settings)==Check(first,settings.Replace("<w:compat/>","<w:trackRevisions/>")))
   throw new Exception("Zoom or tracked changes comparison");
  Console.WriteLine("PASS view zoom ignored, tracking change retained");
  if(args.Length==1)return;
  var body=Backups(args[1]);
  foreach(string file in body)Check(first,File.ReadAllText(file));
  string original=File.ReadAllText(body.First());
  string baseline=Check(first,original);
  var idx=(int[])snapshot.GetMethod("Index",Flags).Invoke(null,new object[]{original});
  if(idx==null||idx.Length<40*3)throw new Exception("Rust paragraph groups not used");
  foreach(int i in new[]{1,64,127,128,129,255,256,257,2048,4095,5999,6000}){
   string key="Record "+i+" ";
   if(original.IndexOf(key,StringComparison.Ordinal)<0)throw new Exception("Fixture text");
   foreach(string replacement in new[]{"Change "+i+" ","替换 👩‍💻 &amp; ", "",key+"</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>"}){
    if(Check(first,original.Replace(key,replacement),i%2==0)==baseline)throw new Exception("Missed edit");
   }
  }
  foreach(string v in new[]{"<w:p/>","<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>","<w:tbl><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl>","<!--pp-same-->","<w:sdt><w:sdtContent><w:p/></w:sdtContent></w:sdt>"}){
   Check(first,original.Replace("<w:body>","<w:body>"+v));
  }
  if(Check(first,original.Replace("Stable header","Edited header"))==baseline)throw new Exception("Missed header edit");
  Check(first,original);Check(first,original,true);Check(second,original);
  foreach(string file in Backups(args[2])) {
   string text=File.ReadAllText(file);
   Check(second,text);Check(second,text,true);
  }
  snapshot.GetMethod("Reset",Flags).Invoke(null,null);
  Check(first,original);
  Console.WriteLine("PASS "+checks+" exact hashes, "+idx.Length/3+" indexed blocks, worker, fallback, document reset");
  if(args.Length<=3)return;
  dynamic word=Activator.CreateInstance(Type.GetTypeFromProgID("Word.Application"));
  try{
   word.Visible=false;word.AutomationSecurity=3;word.DisplayAlerts=0;
   for(int i=3;i<args.Length;i+=2){
    int n=int.Parse(args[i+1]);
    dynamic doc=word.Documents.Open(FileName:Path.GetFullPath(args[i]),ConfirmConversions:false,ReadOnly:true,AddToRecentFiles:false,Visible:false,OpenAndRepair:false);
    try{
     string text=doc.Content.Text;
     if((int)doc.Sections.Count!=n||(int)doc.Tables.Count!=n||(int)doc.InlineShapes.Count!=n||
        (int)doc.Comments.Count!=n||!text.Contains("body-"+(n-1)+"-0"))throw new Exception("Word merge readback "+n);
     Console.WriteLine("PASS real Word reopened "+n+" merged documents and verified sections, tables, images, comments and final body");
    }finally{doc.Close(0);}
   }
  }finally{word.Quit();}
 }
}
