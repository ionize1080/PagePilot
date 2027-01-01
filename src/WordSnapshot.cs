using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;

namespace PagePilot {
 // One bounded, in-memory generation per Word STA. A hit is only a CPU
 // shortcut on *freshly exported* content, never evidence that Word is clean.
 internal static class WordSnapshot {
  const int MaxChars=12*1024*1024;
  [UnmanagedFunctionPointer(CallingConvention.Cdecl,CharSet=CharSet.Unicode)]
  delegate int Split([MarshalAs(UnmanagedType.LPWStr)]string text,int length,[Out]int[] offsets,int capacity);
  [DllImport("kernel32",CharSet=CharSet.Unicode,SetLastError=true)]
  static extern IntPtr LoadLibraryEx(string path,IntPtr reserved,uint flags);
  [DllImport("kernel32",CharSet=CharSet.Ansi,ExactSpelling=true)]
  static extern IntPtr GetProcAddress(IntPtr library,string name);
  static readonly Lazy<Split> Native=new Lazy<Split>(Load);
  static readonly bool Verify=Environment.GetEnvironmentVariable("PAGEPILOT_SNAPSHOT_VERIFY")=="1";
  [ThreadStatic] static WeakReference owner;
  [ThreadStatic] static Task<Image> previous;
  public static void Reset(){previous=null;owner=null;}
  static Split Load(){
   if(!Environment.Is64BitProcess||Environment.GetEnvironmentVariable("PAGEPILOT_DISABLE_RUST")=="1")return null;
   try{
    // Use only the packaged module. Never search the document directory.
    var file=Path.Combine(Connect.Root,"native","pagepilot_snapshot.dll");
    var module=LoadLibraryEx(file,IntPtr.Zero,0x900);
    if(module==IntPtr.Zero)return null;
    var proc=GetProcAddress(module,"pp_snapshot_blocks_v1");
    if(proc!=IntPtr.Zero)return Marshal.GetDelegateForFunctionPointer<Split>(proc);
   }catch(Exception){Connect.Log("snapshot.native.unavailable");}
   return null;
  }
  sealed class Image {
   public string Raw,Canonical,Hash;
   public int[] Blocks;
  }
  static int[] Index(string text){
   if(text.Length>MaxChars)return null;
   int[] offsets=new int[Math.Min(24576,3*(32+text.Length/256))];
   int count=Native.Value(text,text.Length,offsets,offsets.Length);
   if(count<1||count>offsets.Length/3)return null;
   int pos=0;
   for(int i=0;i<count*3;i+=3){
    if(offsets[i]<pos||offsets[i+1]<=offsets[i]||offsets[i+1]>text.Length||offsets[i+2]<0||offsets[i+2]>offsets[i])return null;
    pos=offsets[i+1];
   }
   Array.Resize(ref offsets,count*3);return offsets;
  }
  static string Key(string text,int[] blocks,int i){
   int pos=blocks[i];
   if(blocks[i+2]!=0)return "#"+i;
   const string prefix="<pkg:part pkg:name=\"";
   int start=pos+prefix.Length;
   int end=text.IndexOf('"',start);
   return end<=start||end-start>1024?null:text.Substring(start,end-start);
  }
  static bool Equal(string a,int i,string b,int j,int count)=>string.CompareOrdinal(a,i,b,j,count)==0;
  // Cached regions are entire siblings in an identical namespace context.
  // Reparse all other XML, including related .rels and XLSX parts together.
  // The native scanner rejects comments/DTD so markers cannot be forged by text.
  static string Patch(string raw,int[] blocks,Image old){
   if(old?.Blocks==null||blocks==null)return null;
   int[] prior=old.Blocks;
   var reused=new List<int>();
   var partial=new StringBuilder();
   int cursor=0,total=0;
   const string marker="<!--pp-same-->";
   int checkedBody=-1;
   for(int i=0;i<blocks.Length&&i/3*5<prior.Length;i+=3){
    int j=i/3*5;
    int start=blocks[i],length=blocks[i+1]-start,body=blocks[i+2];
    if(prior[j+2]!=body||prior[j+1]-prior[j]!=length)continue;
    if(body!=0&&checkedBody!=body){
     // The whole XML prefix must be unchanged, including w:document.
     if(!Equal(raw,0,old.Raw,0,body))return null;
     checkedBody=body;
    }
    if(!Equal(raw,start,old.Raw,prior[j],length))continue;
    partial.Append(raw,cursor,start-cursor).Append(marker);
    cursor=start+length;total+=length;reused.Add(j);
   }
   if(total<8192)return null;
   partial.Append(raw,cursor,raw.Length-cursor);
   string normalized=ObjectTools.Canonical(partial.ToString());
   var result=new StringBuilder(raw.Length);
   cursor=0;
   foreach(int j in reused){
    int at=normalized.IndexOf(marker,cursor,StringComparison.Ordinal);
    if(at<0)return null;
    result.Append(normalized,cursor,at-cursor).Append(old.Canonical,prior[j+3],prior[j+4]-prior[j+3]);
    cursor=at+marker.Length;
   }
   if(normalized.IndexOf(marker,cursor,StringComparison.Ordinal)>=0)return null;
   if(WordTiming.Detail)Connect.Log($"snapshot.reuse blocks={reused.Count} chars={total}");
   return result.Append(normalized,cursor,normalized.Length-cursor).ToString();
  }
  static int[] Pair(string raw,int[] a,string canonical){
   if(a==null)return null;
   var b=Index(canonical);
   if(b==null||a.Length!=b.Length)return null;
   var paired=new int[a.Length/3*5];
   for(int i=0,j=0;i<a.Length;i+=3,j+=5){
    var name=Key(raw,a,i);
    if(name==null||name!=Key(canonical,b,i))return null;
    paired[j]=a[i];paired[j+1]=a[i+1];paired[j+2]=a[i+2];
    paired[j+3]=b[i];paired[j+4]=b[i+1];
   }
   return paired;
  }
  static string Sha(string canonical){
   using var sha=SHA256.Create();
   return Convert.ToBase64String(sha.ComputeHash(Encoding.UTF8.GetBytes(canonical)));
  }
  static Image Compute(string raw,Image old){
   using var timing=new WordTiming("snapshot.compute");
   bool cache=raw.Length<=MaxChars&&Native.Value!=null;
   if(cache&&old!=null&&string.Equals(raw,old.Raw,StringComparison.Ordinal)){
    if(WordTiming.Detail)Connect.Log("snapshot.identical");
    if(Verify&&old.Hash!=Sha(ObjectTools.Canonical(raw)))throw new InvalidDataException("Snapshot verification failed");
    return old;
   }
   int[] blocks=null;
   string canonical=null;
   if(cache&&raw.Length>=32768){
    try{
     using var split=new WordTiming("snapshot.partition");
     blocks=Index(raw);
     canonical=Patch(raw,blocks,old);
    }catch(Exception){blocks=null;Connect.Log("snapshot.fallback");}
   }
   if(canonical==null)canonical=ObjectTools.Canonical(raw);
   else if(Verify&&canonical!=ObjectTools.Canonical(raw))throw new InvalidDataException("Incremental XML differs");
   var next=new Image{Hash=Sha(canonical)};
   if(cache){
    next.Raw=raw;
    next.Blocks=Pair(raw,blocks,canonical);
    if(next.Blocks!=null)next.Canonical=canonical;
   }
   return next;
  }
  static Image ReadPrior(object doc){
   if(!ReferenceEquals(owner?.Target,doc))Reset();
   return previous?.Status==TaskStatus.RanToCompletion?previous.Result:null;
  }
  internal static string Digest(object doc,string raw){
   var result=Compute(raw,ReadPrior(doc));
   owner=new WeakReference(doc);previous=Task.FromResult(result);
   return result.Hash;
  }
  // Only immutable strings and indices cross the STA boundary. The receipt
  // is never confirmed without the completed post-state and a fresh read.
  internal static Task<string> Post(object doc,string raw){
   var old=ReadPrior(doc);
   owner=new WeakReference(doc);
   previous=Task.Run(()=>Compute(raw,old));
   return previous.ContinueWith(t=>t.GetAwaiter().GetResult().Hash,TaskScheduler.Default);
  }
 }
}
