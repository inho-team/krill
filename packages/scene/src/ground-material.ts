// Ground material. Mixes in the mirror scene according to wetness. Everything is on the y=0 plane, so depth is not used.
import * as THREE from 'three'
import { NOISE } from './sky.js'

export const mirror: { [k: string]: THREE.IUniform } & {
  tMirror: THREE.IUniform
  uMirrorM: THREE.IUniform<THREE.Matrix4>
} = { tMirror: { value: null }, uMirrorM: { value: new THREE.Matrix4() }, uWet: { value: 1 } }

const LOOK = {
  snow: { color: 0x9a9cae, wet: 0.05 },
  park: { color: 0x8f93a6, wet: 0.05 },
  water: { color: 0x2a2c3c, wet: 0.9 },
  paver: { color: 0x6d6468, wet: 0.45 },
  bike: { color: 0x6a4340, wet: 0.5 },
  asphalt: { color: 0x34323b, wet: 1 },
  paint: { color: 0xc9c6c8, wet: 0.65 },
  yellow: { color: 0xc98a1c, wet: 0.65 },
}

export type Kind = keyof typeof LOOK

export function groundMaterial(kind: Kind): THREE.MeshStandardMaterial {
  const look = LOOK[kind]
  const mat = new THREE.MeshStandardMaterial({
    color: look.color,
    roughness: 0.92,
    metalness: 0,
    envMapIntensity: 0.55,
    depthTest: false,
    depthWrite: false,
  })
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, mirror)
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aEdge; varying float vEdge; varying vec3 vW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdge=aEdge; vW=position;')
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\n${NOISE}
        varying float vEdge; varying vec3 vW; uniform sampler2D tMirror; uniform mat4 uMirrorM; uniform float uWet; float gSnow; float gPud;`,
      )
      .replace(
        '#include <color_fragment>',
        `
        vec2 q=vW.xz; float far=smoothstep(30.,160.,length(vW-cameraPosition));
        float big=fbm(q*.09), fine=mix(fbm(q*1.7),.48,far);
        gPud=smoothstep(.50,.66,big*.8+fine*.25); gSnow=0.;
        diffuseColor.rgb*=.72+.56*fine;
        ${
          kind === 'asphalt'
            ? `
          float grain=mix(h21(floor(q*55.)),.5,smoothstep(4.,22.,length(vW-cameraPosition))); diffuseColor.rgb*=.8+.4*grain;
          gSnow=smoothstep(.78,1.,vEdge+(fine-.5)*.5)*.85; gSnow=max(gSnow,smoothstep(.62,.74,fbm(q*.33+9.)*.7+fine*.3)*.35);`
            : ''
        }
        ${
          kind === 'paver' || kind === 'bike'
            ? `
          vec2 br=q/vec2(.4,.2); br.x+=.5*mod(floor(br.y),2.); vec2 bf=abs(fract(br)-.5);
          float px=length(fwidth(br)); float joint=smoothstep(.5-.04-px,.5,max(bf.x,bf.y));
          diffuseColor.rgb*=mix(1.-.45*joint,.85,smoothstep(.3,1.,px)); diffuseColor.rgb*=mix(.85+.3*h21(floor(br)),1.,smoothstep(.3,1.,px));
          gSnow=smoothstep(.50,.63,big*.55+fine*.5+vEdge*.05);`
            : ''
        }
        ${kind === 'paint' || kind === 'yellow' ? `if(fbm(q*3.1)*.6+fbm(q*.7+3.)*.55<.40) discard; gSnow=0.;` : ''}
        ${kind === 'snow' || kind === 'park' ? `diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.13,.115,.10),smoothstep(.60,.72,fine*.7+big*.38)*${kind === 'park' ? '.75' : '.35'});` : ''}
        ${kind === 'water' ? `gSnow=smoothstep(.5,.62,big)*.8;` : ''}
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.60,.62,.72),gSnow);`,
      )
      .replace(
        '#include <opaque_fragment>',
        `
        { vec3 V=normalize(cameraPosition-vW); float dist=length(cameraPosition-vW);
          vec2 wob=(vec2(vnoise(vW.xz*5.),vnoise(vW.zx*5.+11.))-.5);
          vec4 mp=uMirrorM*vec4(vW,1.); vec2 uv=mp.xy/mp.w;
          float rough=mix(.10,.014,gPud); vec3 r=vec3(0.); float ws=0.; float j=h21(gl_FragCoord.xy*.71);
          uv+=wob*vec2(.03,.02)*(1.-gPud*.7)/(1.+dist*.05);
          for(int i=0;i<7;i++){ float t=(float(i)+j)/7.-.5; float w=1.-abs(t)*1.4; vec2 o=vec2((h21(gl_FragCoord.xy+float(i))-.5)*rough*.22,t*rough*2.2);
            r+=min(texture2D(tMirror,clamp(uv+o,.002,.998)).rgb,vec3(6.))*w; ws+=w; }
          r/=ws; float fr=.035+.965*pow(1.-max(V.y,0.),5.);
          float k=uWet*${look.wet.toFixed(2)}*mix(.30,1.,gPud)*(1.-gSnow*.92)*clamp(fr*1.35+.04,0.,.8);
          outgoingLight=mix(outgoingLight,r,k); }
        #include <opaque_fragment>`,
      )
  }
  mat.customProgramCacheKey = () => `ground-${kind}`
  return mat
}
