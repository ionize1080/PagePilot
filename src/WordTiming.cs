using System;
using System.Diagnostics;
using System.Globalization;

namespace PagePilot {
 // Record phase names and timings only. Do not log XML, text or paths.
 internal struct WordTiming : IDisposable {
  internal static readonly bool Detail=Environment.GetEnvironmentVariable("PAGEPILOT_WORD_PERF")=="1";
  readonly long start;
  readonly string name;
  internal WordTiming(string name){
   this.name=name;
   start=Stopwatch.GetTimestamp();
  }
  public void Dispose(){
   double ms=(Stopwatch.GetTimestamp()-start)*1000.0/Stopwatch.Frequency;
   if(Detail||ms>=500)Connect.Log("word.phase "+name+" ms="+ms.ToString("F3",CultureInfo.InvariantCulture));
  }
 }
}
