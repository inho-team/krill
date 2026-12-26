// Building exterior walls. Draws windows, lights and ground-floor shops with a shader.
import * as THREE from 'three'
import { NOISE } from './sky.js'

export function houseMaterial(): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0 })
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace(
        '#include <common>',
        '#include <common>\nattribute vec2 aCell; attribute vec4 aInfo; attribute float aTop; varying vec2 vCell; varying vec4 vInfo; varying float vTop; varying vec3 vW; varying vec3 vN;',
      )
      .replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvCell=aCell; vInfo=aInfo; vTop=aTop; vW=position; vN=normal;',
      )
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${NOISE}
        varying vec2 vCell; varying vec4 vInfo; varying float vTop; varying vec3 vW; varying vec3 vN;
        float gRough; float gMetal; vec3 gGlow;
        float band(float x,float a,float b,float w){ return smoothstep(a-w,a+w,x)*(1.-smoothstep(b-w,b+w,x)); }
        // Extends the line of sight to the inner walls of a box, as if there were a room behind the window.
        vec3 room(vec2 f,vec2 size,float depth,float id,vec3 warm){
          vec3 t=vec3(-vN.z,0.,vN.x)*-1.; vec3 d=normalize(vW-cameraPosition);
          vec3 r=vec3(dot(d,t),d.y,max(-dot(d,vN),.02)); vec3 p=vec3(f*size,0.);
          vec3 k=(vec3(step(0.,r.x)*size.x,step(0.,r.y)*size.y,depth)-p)/(r+vec3(1e-4)); float m=min(min(k.x,k.y),k.z);
          vec3 h=p+r*m; float back=step(k.z,m+1e-4); float ceilv=step(k.y,m+1e-4)*step(0.,r.y); float flo=step(k.y,m+1e-4)*step(r.y,0.);
          vec3 c=warm*(.75-.35*h.z/depth); c*=mix(1.,.55,flo); c+=warm*ceilv*smoothstep(.12,.05,abs(fract(h.z*.6)-.5))*1.6;
          float shelf=step(.12,fract(h.y*2.1))*step(.06,fract(h.x*.9+id)); vec3 goods=vec3(.5,.36,.24)+.42*vec3(h21(floor(vec2(h.x*6.,h.y*2.1))+id),h21(floor(vec2(h.x*6.,h.y*2.1))+id+3.),h21(floor(vec2(h.x*6.,h.y*2.1))+id+5.));
          c*=mix(vec3(1.),goods*shelf+.12,back*step(h.y,size.y*.66)*step(.12,fract(id*7.3)));
          return c; }`,
      )
      .replace(
        '#include <color_fragment>',
        `
        float seed=vInfo.x, kind=vInfo.y, H=vInfo.z; gRough=.88; gMetal=0.; gGlow=vec3(0.); vec3 base; float y=vCell.y;
        float grime=mix(fbm(vW.xz*.35+vW.y*.21),.5,.35);
        if(kind>8.5){ float sn=smoothstep(.34,.52,fbm(vW.xz*.22)+.12); base=mix(vec3(.17,.16,.17),vec3(.60,.62,.72),sn); }
        else if(kind>7.5){ base=vec3(.30,.29,.31)*(.7+.6*grime); }
        else {
          float fh=kind<.5?3.9:kind<1.5?2.9:3.8; float shopH=4.6;
          float yy=vInfo.w>.5?(y-shopH):y; float fl=floor(yy/fh); float fy=fract(yy/fh); float cu=floor(vCell.x); float fx=fract(vCell.x);
          float wx=fwidth(vCell.x)*.7+.004, wy=fwidth(yy/fh)*.7+.004; float lod=smoothstep(.35,1.1,max(wx,wy)*2.);
          float r=h21(vec2(cu,fl)+seed*91.); float rf=h21(vec2(fl,seed*57.)); float win; vec3 glass=vec3(.05,.06,.08); vec3 warm; float litP;
          if(kind<.5){
            vec3 fr=seed<.3?vec3(.10,.11,.13):seed<.6?vec3(.34,.35,.38):vec3(.20,.22,.25); base=fr;
            win=band(fx,.045,.955,wx)*band(fy,seed<.45?.05:.24,.97,wy); litP=.20+.30*rf; float g2=h21(vec2(floor(cu/4.),fl)+seed*13.); r=mix(r,g2,.75);
            warm=mix(vec3(1.,.66,.34),vec3(.72,.84,1.),step(.78,h21(vec2(fl,seed*7.))))*.95;
            glass=mix(vec3(.035,.05,.07),vec3(.05,.075,.085),seed);
          } else if(kind<1.5){
            base=mix(vec3(.62,.58,.53),vec3(.52,.51,.52),step(.5,seed)); base=mix(base,vec3(.30,.26,.25),band(mod(cu,5.),3.5,4.5,.01)*.55);
            if(y<8.7) base=vec3(.27,.24,.23);
            float type=h21(vec2(cu,seed*31.)); float wd=type<.55?.86:.62; win=band(fx,.5-wd*.5,.5+wd*.5,wx)*band(fy,type<.55?.20:.36,.84,wy);
            base*=1.-.35*band(fy,.0,.05,wy); win*=1.-.7*band(fx,.485,.515,wx); litP=.36; warm=mix(vec3(1.,.47,.17),vec3(1.,.72,.42),h21(vec2(cu+9.,fl)));
          } else {
            vec3 st=seed<.35?vec3(.36,.22,.16):seed<.7?vec3(.45,.40,.35):vec3(.27,.27,.29); base=st;
            vec2 pn=vec2(vCell.x*2.,yy/1.9); base*=.9+.18*h21(floor(pn)+seed*9.); base*=1.-.25*(1.-band(fract(pn.x),.02,.98,wx*2.))*(1.-lod);
            win=band(fx,.12,.88,wx)*band(fy,.24,.80,wy); win*=1.-.6*band(fx,.49,.51,wx); litP=.42; warm=mix(vec3(1.,.56,.24),vec3(1.,.84,.62),step(.3,r));
          }
          base*=.72+.55*grime; base*=mix(.55,1.,smoothstep(0.,3.,y));
          float on=step(r,litP); float dim=.35+.9*h21(vec2(fl+3.,cu)+seed); float edge=.75+.25*fy;
          float curtain=kind>.5&&kind<1.5?mix(1.,.45,step(.5,h21(vec2(cu,fl)+4.))*step(fx,.5)):1.;
          vec3 glow=warm*on*dim*edge*curtain; vec3 avg=warm*litP*.62; glow=mix(glow,avg,lod);
          if(yy>H-fh*.35-(vInfo.w>.5?shopH:0.)) win=0.;
          if(vInfo.w>.5&&y<shopH){ // ground-floor shop
            float su=vCell.x*(kind<.5?1.5:3.2)/4.8; float sc=floor(su), sf=fract(su); float sw=fwidth(su)+.002; float yw=fwidth(y)+.002; float id=h21(vec2(sc,seed*77.));
            win=band(sf,.03,.97,sw)*band(y,.35,3.25,yw); win*=1.-.8*band(fract(sf*3.),.985,1.02,sw*3.)-.0; base=vec3(.11,.105,.11);
            float open=step(id,.74); vec3 w2=id<.25?vec3(1.,.70,.40):id<.5?vec3(1.,.90,.76):vec3(.92,.97,1.);
            glow=open*room(vec2(sf,(y-.1)/3.4),vec2(4.8,3.4),5.,id,w2)*.46+(1.-open)*vec3(.02);
          }
          base=mix(base,glass,win); gRough=mix(gRough,.07,win); gMetal=win*.55; gGlow=glow*win*(vInfo.w>.5&&y<shopH?1.:.55);
          if(kind<.5&&vInfo.w>.5&&y>=shopH) gRough=mix(gRough,.35,(1.-win)*.8);
          // Snow on window sills and railings
          base=mix(base,vec3(.62,.64,.74),smoothstep(H-.22,H-.1,y)*.9);
        }
        diffuseColor.rgb=base;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor=gRough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor=gMetal;')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance+=gGlow;')
  }
  return mat
}
