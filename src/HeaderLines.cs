using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;

namespace PagePilot {
 // Word keeps the paragraph mark (and its borders) after deleting header text.
 // Never clear all borders, unlink sections, reset a style or replace the story.
 internal static class HeaderLines {
  const int Top=-1,Bottom=-3,WithinTable=12,Undefined=9999999;
  static dynamic Story(dynamic doc,bool footer,int section,int type){
   dynamic s=doc.Sections[section];
   return footer?s.Footers[type]:s.Headers[type];
  }
  static int Through(dynamic doc,bool footer,int section,int type,int total){
   while(section<total&&(bool)Story(doc,footer,section+1,type).LinkToPrevious)section++;
   return section;
  }
  static int Number(Dictionary<string,object> obj,string key)=>
    obj.TryGetValue(key,out var value)&&value is int v?v:0;
  static bool Allowed(dynamic doc)=>!(bool)doc.ReadOnly&&(int)doc.ProtectionType==-1&&!(bool)doc.TrackRevisions;
  static bool Safe(dynamic p)=>!(bool)p.Range.Information[WithinTable]&&p.Range.ParentContentControl==null&&
    (int)p.Range.ContentControls.Count==0&&(int)p.Range.Revisions.Count==0&&!(bool)p.Style.AutomaticallyUpdate;
  static object Reject(string code)=>new{status="not_applied",code};

  internal static object Inspect(dynamic doc,Dictionary<string,object> args){
   string area=(string)args["area"];
   bool footer=area=="footer";
   int total=(int)doc.Sections.Count,start=Number(args,"start"),count=Number(args,"count");
   if((!footer&&area!="header")||start<1||start>total||count<1||count>32)
    throw new ArgumentException("请指定 header 或 footer、有效的起始节和 1–32 节的检查范围。");
   var groups=new List<object>();var warnings=new List<object>();
   int last=Math.Min(total,start+count-1);
   bool editable=Allowed(doc);
   for(int type=1;type<=3;type++){
    int section=start;
    while(section<=last){
     int owner=section,next=section+1;
     try{
      while(owner>1&&(bool)Story(doc,footer,owner,type).LinkToPrevious)owner--;
      int through=Through(doc,footer,section,type,total);
      next=through+1;
      // Inactive first/even stories can coexist with active linked sections.
      // Access the range only on an existing, enabled story.
      int active=section;
      while(active<=Math.Min(last,through)&&!(bool)Story(doc,footer,active,type).Exists)active++;
      if(active>Math.Min(last,through))continue;
      dynamic story=Story(doc,footer,active,type),r=story.Range;
      int paragraphs=(int)r.Paragraphs.Count,tables=(int)r.Tables.Count,fields=(int)r.Fields.Count;
      int shapes=0,lines=0;
      try{
       dynamic list=r.ShapeRange;
       shapes=(int)list.Count;
       for(int i=1;i<=Math.Min(shapes,128);i++)if((int)list[i].Type==9)lines++;
      }catch{shapes=-1;} // Range.ShapeRange is not supported on every story.
      var borders=new List<object>();
      for(int i=1;i<=Math.Min(paragraphs,256);i++){
       dynamic p=r.Paragraphs[i];
       if((bool)p.Range.Information[WithinTable])continue;
       foreach(int edgeId in new[]{Bottom,Top}){
        int lineStyle=(int)p.Borders[edgeId].LineStyle;
        if(lineStyle==0)continue;
        var target=new{section=owner,through,type,paragraph=i,edge=edgeId==Bottom?"bottom":"top"};
        bool removable=editable&&lineStyle!=Undefined&&Safe(p);
        borders.Add(new{target,lineStyle,removable,empty=string.IsNullOrWhiteSpace((string)p.Range.Text),
          style=(string)p.Style.NameLocal});
       }
      }
      groups.Add(new{section=owner,through,type,active,paragraphs,tables,fields,shapes,lineShapes=lines,
        inlineShapes=(int)r.InlineShapes.Count,borders,truncated=paragraphs>256||shapes>128});
     }catch(Exception){
      warnings.Add(new{section,type,reason="story_unavailable"});
     }finally{section=next;}
    }
   }
   return new{area,revision=ObjectTools.Hash(doc),totalSections=total,nextStart=last<total?(int?)(last+1):null,groups,warnings};
  }

  internal static object Remove(Connect host,dynamic doc,Dictionary<string,object> args,bool preview){
   if(!args.TryGetValue("document",out var path)||!Equals(path,(string)doc.FullName)||
      !args.TryGetValue("expected_revision",out var revision)||!Equals(revision,(string)ObjectTools.Hash(doc)))return Reject("CHANGED");
   if(!Allowed(doc))return Reject("UNSUPPORTED");
   if(!args.TryGetValue("area",out var area)||!Equals(area,"header")&&!Equals(area,"footer")||
      !args.TryGetValue("targets",out var list)||!(list is ArrayList items)||items.Count<1||items.Count>32)return Reject("INVALID");
   bool footer=Equals(area,"footer");
   var seen=new HashSet<string>();
   var changes=new List<Action>();var checks=new List<Func<bool>>();
   int total=(int)doc.Sections.Count;
   foreach(var item in items){
    if(!(item is Dictionary<string,object> target)||target.Count!=5||!target.TryGetValue("edge",out var edge))return Reject("INVALID");
    int section=Number(target,"section"),through=Number(target,"through"),type=Number(target,"type"),index=Number(target,"paragraph");
    if(section<1||through<section||through>total||type<1||type>3||index<1||index>256||
       (!Equals(edge,"bottom")&&!Equals(edge,"top")))return Reject("INVALID");
    if(!seen.Add(section+"/"+type+"/"+index+"/"+edge))return Reject("OVERLAP");
    if((section>1&&(bool)Story(doc,footer,section,type).LinkToPrevious)||through!=Through(doc,footer,section,type,total))
     return Reject("LINKED");
    int active=section;
    while(active<=through&&!(bool)Story(doc,footer,active,type).Exists)active++;
    if(active>through)return Reject("CHANGED");
    dynamic story=Story(doc,footer,active,type),range=story.Range;
    if(index>(int)range.Paragraphs.Count)return Reject("INVALID");
    dynamic p=range.Paragraphs[index];
    if(!Safe(p))return Reject("UNSUPPORTED");
    int id=Equals(edge,"bottom")?Bottom:Top,lineStyle=(int)p.Borders[id].LineStyle;
    if(lineStyle==0||lineStyle==Undefined)return Reject("INVALID");
    string text=(string)range.Text;
    int fields=(int)range.Fields.Count,tables=(int)range.Tables.Count;
    changes.Add(()=>p.Borders[id].LineStyle=0);
    checks.Add(()=> (int)story.Range.Paragraphs[index].Borders[id].LineStyle==0&&
     (string)story.Range.Text==text&&(int)story.Range.Fields.Count==fields&&(int)story.Range.Tables.Count==tables&&
     through==Through(doc,footer,section,type,total));
   }
   if(preview)return new{status="ready"};
   if(!args.TryGetValue("snapshot",out var data)||!(data is Dictionary<string,object> snapshot)||
      !host.MatchesWindow(snapshot)||!snapshot.TryGetValue("hash",out var digest)||!Equals(digest,revision))return Reject("CHANGED");
   return ObjectTools.Mutate((object)doc,"remove_"+area+"_lines",()=>{
    foreach(var change in changes)change();
    if(!checks.All(check=>check()))throw new InvalidOperationException("边框回读不一致。");
   },(string)revision,changes.Count);
  }
 }
}
