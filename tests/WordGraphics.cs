using System;
using System.IO;
using System.Linq;
using System.Collections;
using System.Collections.Generic;

partial class ObjectRegression {
 static void Graphics(string folder,string[] args){
  Console.WriteLine("FIXTURE "+folder);
  int major=(int)double.Parse((string)app.Version,System.Globalization.CultureInfo.InvariantCulture);
  int[] modes=args.Contains("--quick")?new[]{14}:new[]{12,14,15,65535};
  foreach(int mode in modes){
   if(major<15&&mode==15)continue;
   doc.Close(0);doc=app.Documents.Add();doc.SetCompatibilityMode(mode);
   doc.Content.Text="Flow\rVector\rTree\rEnd\r";doc.Content.NoProofing=1;
   Console.WriteLine("MODE "+mode);
   void Figure(string type,object parameters,int at){
    int start=doc.Paragraphs[at].Range.Start;
    Create(type,json.Serialize(parameters),json.Serialize(new{start,end=start}));
   }
   void Change(string op,object p,int index=0)=>Edit("shape",op,",\"parameters\":"+json.Serialize(p),"{}",index);
   string path=Path.Combine(folder,"native-"+mode+".docx");
   void Save(){
    doc.SaveAs2(path,16,AddToRecentFiles:false);
    doc.Close(0);doc=app.Documents.Open(path,AddToRecentFiles:false);
   }
   int CountLinks(dynamic group){
    int count=0;
    for(int k=1;k<=(int)group.CanvasItems.Count;k++){
     dynamic item=group.CanvasItems[k];
     if((int)item.Connector!=0&&(int)item.ConnectorFormat.BeginConnected!=0&&(int)item.ConnectorFormat.EndConnected!=0)count++;
    }
    return count;
   }
   if(!args.Contains("--plain")){
    Figure("flowchart",new{mermaid="flowchart TD; A(Start) --> B{Ready?}; B -->|Yes| C[Proceed]; B -->|No| D[Revise]; C --> E(Done); D --> E"},1);
    Assert(CountLinks(doc.Shapes[1])==5,"five live connections");
    Save();
    dynamic group=doc.Shapes[1];
    Assert(CountLinks(group)==5,"connections survived save");
    dynamic link=group.CanvasItems[6];
    float width=link.Width;
    group.CanvasItems[2].IncrementLeft(18);
    Assert(Math.Abs((float)link.Width-width)>5,"connector follows moved node");
    group.CanvasItems[2].IncrementLeft(-18);
    Figure("smartart",new{layout="hierarchy",nodes=new object[]{"Hub",new{text="First",level=2},new{text="Child",level=3},new{text="Next",level=2}}},4);
    Edit("smartart","smartart_text",",\"parameters\":{\"index\":1,\"old\":\"Hub\",\"text\":\"Head\"}");
    Save();
    dynamic art=doc.InlineShapes[1].SmartArt;
    Assert((int)art.AllNodes.Count==4&&(int)art.AllNodes.Item(3).Level==3&&(string)art.AllNodes.Item(1).TextFrame2.TextRange.Text=="Head","SmartArt node text and hierarchy reopened");
    Figure("vector",new{width=320,height=160,items=new object[]{
     new{type="roundRect",x=5,y=6,width=75,height=34,text="One",style=new{fill=new{angle=25,stops=new[]{new{at=0.0,color="C8E6FE"},new{at=0.5,color="A9DAF0"},new{at=1.0,color="85C6D8"}}},color="1A3151",stroke="5883A4",weight=1.5,bold=true,size=12,east_asia="宋体",shadow=true,shadow_opacity=.3,shadow_blur=4}},
     new{type="rect",x=103,y=12,width=75,height=34,text="Two",style=new{fill="E7F7F2",dash="dash",stroke="278777"}},
     new{type="ellipse",x=239,y=17,width=75,height=34,text="Three",style=new{fill="FFF1CC",stroke="B37221"}},
     new{type="path",points=new[]{new[]{15,105},new[]{40,55,105,145,165,108},new[]{202,78,249,125,300,80}},style=new{stroke="097887",weight=2.6}},
     new{type="polyline",points=new[]{new[]{8,150},new[]{35,124},new[]{65,140}},style=new{stroke="7648A1"}},
     new{type="arrow",x=180,y=145,x2=307,y2=145,style=new{head="diamond",tail="triangle",stroke="36526B",weight=2}}
    }},3);
    dynamic canvas=doc.Shapes[2];
    Assert((int)canvas.CanvasItems.Count==6&&(int)canvas.CanvasItems[1].Fill.GradientStops.Count==3,"vector paths and gradient");
    var inspect=Args("{\"kind\":\"shape\",\"start\":2,\"count\":1,\"scope\":{\"style_index\":1}}");
    inspect["document"]=(string)doc.FullName;
    string style=json.Serialize(Call("Execute",host,"pagepilot_objects",inspect));
    Assert(style.Contains("Fill.GradientStops")&&style.Contains("TextFrame.TextRange.Font.Size"),"gradient and typography read back");
    Change("align",new{indices=new[]{1,2,3},mode="top"},1);
    Change("distribute",new{indices=new[]{1,2,3},mode="horizontal"},1);
    Change("vector_style",new{index=2,style=new{italic=true,opacity=.84,stroke_opacity=.8,weight=1.5}},1);
    Change("group",new{indices=new[]{1,2,3}},1);
    int gi=Enumerable.Range(1,(int)canvas.CanvasItems.Count).First(i=>(int)canvas.CanvasItems[i].Type==6);
    Change("ungroup",new{index=gi},1);
    Save();
    Assert((int)doc.Shapes.Count==2&&(int)doc.Shapes[2].CanvasItems.Count==6,"ungroup retained all shapes");
    Assert(((string)doc.Content.Text).Contains("End"),"body retained");
    doc.ExportAsFixedFormat(Path.Combine(folder,"native-"+mode+".pdf"),17);
   }
   doc.Close(0);doc=app.Documents.Add();doc.SetCompatibilityMode(mode);doc.Content.Text="Body\r";
   for(int j=0;j<3;j++)doc.Shapes.AddShape(1,10f+j*j*40,15f+j*65,32f,25f,doc.Range(0,0));
   void Many(string op,string m){
    var handles=new[]{Handle("shape","{}",1),Handle("shape","{}",2)};
    Change(op,new{handles,mode=m});
   }
   Many("align","left");Many("distribute","vertical");
   // Current Word disables grouping body shapes on an invisible document.
   // Exercise the same interactive document state as the desktop add-in.
   app.WindowState=2;app.Visible=true;doc.Activate();
   Many("group","");
   Assert((int)doc.Shapes.Count==1&&(int)doc.Shapes[1].Type==6,"floating group");
   Change("ungroup",new{});
   Assert((int)doc.Shapes.Count==3,"floating ungroup");
   app.Visible=false;
   Console.WriteLine("PASS GRAPHICS mode "+mode);
  }
 }
}
