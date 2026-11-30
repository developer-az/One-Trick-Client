# Renders augment selection screens for verify_mayhem_sweep.ts, in the layout measured
# from real-match photos (2026-11-29): title, tag line, description; cards scale with height.
# shortcut: Georgia stands in for League's font, and card art is flat colour; upgrade when real captures exist.
param([string]$Spec, [string]$OutDir)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.Drawing; using System.Drawing.Drawing2D; using System.Drawing.Text; using System.Collections.Generic;
public static class Roll {
  static Color C(string s){ var p=s.Split(','); return Color.FromArgb(int.Parse(p[0]),int.Parse(p[1]),int.Parse(p[2])); }
  public static void Draw(string path,int w,int h,string theme,string bg,string[] titles,string[] tags,double[] xs){
    using(var im=new Bitmap(w,h)) using(var g=Graphics.FromImage(im)){
      g.SmoothingMode=SmoothingMode.AntiAlias; g.TextRenderingHint=TextRenderingHint.AntiAliasGridFit;
      float k=h/1080f; var r=new Random(7);
      int lo=bg=="dark"?4:bg=="light"?120:20, hi=bg=="dark"?70:bg=="light"?245:210;
      g.Clear(bg=="dark"?Color.FromArgb(14,20,34):bg=="light"?Color.FromArgb(205,200,185):Color.FromArgb(120,110,90));
      for(int i=0;i<700;i++){ float x=r.Next(w),y=r.Next(h),s=r.Next(8,90)*k; using(var b=new SolidBrush(Color.FromArgb(r.Next(lo,hi),r.Next(lo,hi),r.Next(lo,hi)))) g.FillPolygon(b,new[]{new PointF(x,y),new PointF(x+s,y+(float)r.NextDouble()*s),new PointF(x+(float)r.NextDouble()*s,y+s)}); }
      var sf=new StringFormat{Alignment=StringAlignment.Center,LineAlignment=StringAlignment.Center,FormatFlags=StringFormatFlags.NoClip};
      var one=new StringFormat(sf); one.FormatFlags|=StringFormatFlags.NoWrap;
      string[] themes=theme.Split('+');
      for(int i=0;i<titles.Length;i++){
        string t=themes[i%themes.Length]; float X=(float)(xs[i]*w);
        string rim,top,bot;
        if(t=="silver"){rim="215,225,232";top="26,30,36";bot="44,50,58";}
        else if(t=="gold"){rim="250,214,120";top="30,22,10";bot="66,48,20";}
        else if(t=="pink"){rim="255,225,215";top="4,14,30";bot="4,34,70";}
        else if(t=="indigo"){rim="190,170,255";top="9,18,38";bot="8,15,41";}
        else {rim="225,180,255";top="20,10,40";bot="46,20,78";}
        float n=titles.Length==4?0.82f:1f, hw=160*k*n, iw=135*k*n;
        using(var b=new SolidBrush(C(rim))) g.FillRectangle(b,X-hw,193*k,2*hw,522*k);
        var inner=new RectangleF(X-iw,215*k,2*iw,478*k);
        using(var b=new LinearGradientBrush(inner,C(top),C(bot),90f)) g.FillRectangle(b,inner);
        using(var white=new SolidBrush(Color.FromArgb(245,245,240))) using(var f=new Font("Georgia",22*k,FontStyle.Bold,GraphicsUnit.Pixel)) using(var small=new Font("Georgia",13*k,FontStyle.Bold,GraphicsUnit.Pixel)){
          // A title wider than the card wraps onto two lines, centred on the title row.
          g.DrawString(titles[i],f,white,new RectangleF(X-iw,(440-30)*k,2*iw,60*k),sf);
          bool two=g.MeasureString(titles[i],f).Width>2*iw; float ty=two?486:468;
          string[] tg=tags[i].Split('+'); float total=0; var ws=new List<float>();
          foreach(var s in tg){ float m=g.MeasureString(s,small).Width+8*k; ws.Add(m); total+=m+6*k; } total-=6*k;
          float x=X-total/2;
          for(int j=0;j<tg.Length;j++){ using(var b=new SolidBrush(tg[j]=="Questline"?Color.FromArgb(235,200,60):Color.FromArgb(225,225,230))) g.FillRectangle(b,x,(ty-9)*k,ws[j],18*k); using(var ink=new SolidBrush(Color.FromArgb(20,25,40))) g.DrawString(tg[j],small,ink,x+ws[j]/2,ty*k,one); x+=ws[j]+6*k; }
          string[] body={"Gain 30 max Health every","time you cast an ability.","","Deal 12% more damage","while above half Health."};
          for(int j=0;j<body.Length;j++) if(body[j]!="") g.DrawString(body[j],small,white,X,(520+16*j)*k,one);
        }
      }
      // After a pick the screen still has text: the read is never simply empty.
      if(titles.Length==0) using(var white=new SolidBrush(Color.FromArgb(245,245,240))) using(var f=new Font("Georgia",16*k,FontStyle.Bold,GraphicsUnit.Pixel)) foreach(var t in new[]{new{s="LEVEL UP! +3",x=.5f,y=.72f},new{s="Ashe",x=.62f,y=.60f},new{s="Rumble",x=.40f,y=.30f},new{s="You have slain an enemy",x=.5f,y=.25f}}){ using(var dark=new SolidBrush(Color.FromArgb(10,14,20))) g.FillRectangle(dark,t.x*w-130*k,t.y*h-14*k,260*k,28*k); g.DrawString(t.s,f,white,t.x*w,t.y*h,one); }
      // The capture's own crop (offer band), so the pixel gate samples what it samples in a match.
      int L=(int)(w*0.08),T=(int)(h*0.18),W=(int)(w*0.84),Hh=(int)(h*0.62);
      using(var crop=im.Clone(new Rectangle(L,T,W,Hh),im.PixelFormat)) crop.Save(path,System.Drawing.Imaging.ImageFormat.Png);
    }
  }
}
'@
$n = 0
foreach ($s in (Get-Content -LiteralPath $Spec -Raw -Encoding UTF8 | ConvertFrom-Json)) {
  [Roll]::Draw((Join-Path $OutDir $s.file), $s.w, $s.h, $s.theme, $s.bg, [string[]]@($s.titles), [string[]]@($s.tags), [double[]]@($s.xs))
  $n++
}
Write-Output "rendered $n"
