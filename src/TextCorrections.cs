using System;
using System.Collections;
using System.Collections.Generic;
using System.Linq;

namespace PagePilot {
 // Every edit refers to a unique literal in the original paragraph. Positions
 // are checked against Word itself, never inferred from the selection.
 internal static class TextCorrections {
  sealed class Edit {
   internal int Paragraph,Start,End;
   internal string Old,New;
  }
  static object Reject(string code)=>new{status="not_applied",code};
  static bool Literal(object value)=>value is string s&&s.Length>0&&s.Length<=512&&
    !s.Any(c=>char.IsControl(c)||c=='\u2028'||c=='\u2029'||(c>='\u202a'&&c<='\u202e')||(c>='\u2066'&&c<='\u2069'));
  internal static object Execute(Connect host,dynamic doc,Dictionary<string,object> args,bool preview){
   if(!args.TryGetValue("document",out var path)||!Equals(path,(string)doc.FullName)||
      !args.TryGetValue("expected_revision",out var revision)||
      !Equals(revision,host.TextRevision(doc,(int)doc.Paragraphs.Count)))return Reject("CHANGED");
   if((bool)doc.ReadOnly||(int)doc.ProtectionType!=-1||(bool)doc.TrackRevisions)return Reject("UNSUPPORTED");
   if(!args.TryGetValue("replacements",out var list)||!(list is ArrayList items)||items.Count<1||items.Count>32)return Reject("INVALID");
   var edits=new List<Edit>();
   var original=new Dictionary<int,string>();
   int itemIndex=0;
   foreach(var entry in items){
    itemIndex++;
    object Problem(string code)=>new{status="not_applied",code,itemIndex};
    if(!(entry is Dictionary<string,object> item)||item.Count!=3||
       !item.TryGetValue("paragraph",out var number)||!(number is int index)||index<1||index>(int)doc.Paragraphs.Count||
       !item.TryGetValue("old",out var oldValue)||!Literal(oldValue)||
       !item.TryGetValue("new",out var newValue)||!Literal(newValue)||Equals(oldValue,newValue))return Problem("INVALID");
    string oldText=(string)oldValue,newText=(string)newValue;
    dynamic p=doc.Paragraphs[index].Range;
    // Information[wdWithInTable] forces repagination and can change the
    // first Flat OPC snapshot of an otherwise untouched document.
    if((int)p.Tables.Count>0||(int)p.Fields.Count>0||(int)p.ContentControls.Count>0||
       p.ParentContentControl!=null||(int)p.Revisions.Count>0||(int)p.InlineShapes.Count>0||
       (int)p.OMaths.Count>0)return Problem("UNSUPPORTED");
    string text=(string)p.Text??"";
    original[index]=text;
    int offset=text.IndexOf(oldText,StringComparison.Ordinal);
    if(offset<0||offset!=text.LastIndexOf(oldText,StringComparison.Ordinal))return Problem("AMBIGUOUS");
    int start=(int)p.Start+offset,end=start+oldText.Length;
    // Word offsets can differ from UTF-16 in paragraphs containing objects.
    if(text.Length!=(int)p.End-(int)p.Start||end>=(int)p.End||(string)doc.Range(start,end).Text!=oldText)return Problem("UNSUPPORTED");
    if(edits.Any(e=>start<e.End&&end>e.Start))return Problem("OVERLAP");
    edits.Add(new Edit{Paragraph=index,Start=start,End=end,Old=oldText,New=newText});
   }
   if(preview)return new{status="ready"};
   if(!args.TryGetValue("snapshot",out var data)||!(data is Dictionary<string,object> snapshot)||
      !host.MatchesWindow(snapshot)||!snapshot.TryGetValue("hash",out var digest)||!(digest is string hash))
    return Reject("CHANGED");
   var ordered=edits.OrderByDescending(e=>e.Start).ToList();
   return ObjectTools.Mutate((object)doc,"replace_batch",()=>{
    foreach(var edit in ordered){
     dynamic range=doc.Range(edit.Start,edit.End);
     if((string)range.Text!=edit.Old)throw new InvalidOperationException("正文已变化。");
     int relative=edit.Start-(int)doc.Paragraphs[edit.Paragraph].Range.Start;
     original[edit.Paragraph]=original[edit.Paragraph].Remove(relative,edit.Old.Length).Insert(relative,edit.New);
     range.Text=edit.New;
    }
    foreach(var pair in original)
     if((string)doc.Paragraphs[pair.Key].Range.Text!=pair.Value)throw new InvalidOperationException("替换后回读不一致。");
   },hash,edits.Count);
  }
 }
}
