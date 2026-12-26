// Sunset sky, sun, and fog tinted toward the sun.
import * as THREE from 'three'

const az = THREE.MathUtils.degToRad(264)
const el = THREE.MathUtils.degToRad(7.5)
export const SUN = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el))
const sunGLSL = `vec3(${SUN.toArray()
  .map((v) => v.toFixed(5))
  .join(',')})`

export const NOISE = /* glsl */ `
float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=mat2(1.6,1.2,-1.2,1.6)*p; a*=.5; } return s; }
`

const haze = (s: string) =>
  `(mix(vec3(.15,.115,.21), vec3(.62,.215,.085), pow(${s}, 2.6)) + vec3(.9,.36,.09) * pow(${s}, 40.) * .55)`

// Changes the fog of all materials. Orange when looking toward the sun, purplish gray when facing away.
export function installFog(): void {
  const C = THREE.ShaderChunk as Record<string, string>
  C.fog_pars_vertex = `#ifdef USE_FOG
  varying vec3 vFogRay;
#endif`
  C.fog_vertex = `#ifdef USE_FOG
  vFogRay = transpose(mat3(viewMatrix)) * mvPosition.xyz;
#endif`
  C.fog_pars_fragment = `#ifdef USE_FOG
  uniform vec3 fogColor; varying vec3 vFogRay;
  uniform float fogDensity;
#endif`
  C.fog_fragment = `#ifdef USE_FOG
  float fogD = length(vFogRay);
  float fogA = 1. - exp(-pow(fogD * fogDensity, 1.35));
  float fogS = max(dot(vFogRay / fogD, ${sunGLSL}), 0.);
  vec3 fogC = ${haze('fogS')};
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogC, fogA * .93);
#endif`
}

export type Sky = THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>

export function makeSky(): Sky {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    uniforms: { uTime: { value: 0 } },
    vertexShader: `varying vec3 vDir; void main(){ vDir=(modelMatrix*vec4(position,0.)).xyz; gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*position,1.); }`,
    fragmentShader: `${NOISE}
      varying vec3 vDir; uniform float uTime;
      void main(){
        vec3 d=normalize(vDir); float y=max(d.y,0.); float s=max(dot(d,${sunGLSL}),0.);
        vec3 low=mix(vec3(.24,.145,.24),vec3(.95,.27,.06),pow(s,1.7));
        vec3 mid=mix(vec3(.14,.12,.26),vec3(.50,.17,.13),pow(s,1.5));
        vec3 top=vec3(.055,.065,.16);
        vec3 c=mix(low,mid,smoothstep(0.,.22,y)); c=mix(c,top,smoothstep(.15,.85,y));
        vec2 uv=d.xz/(y+.13);
        float n=fbm(uv*vec2(.55,1.5)+vec2(uTime*.004,3.)); float n2=fbm(uv*vec2(1.7,3.6)+7.);
        float cl=smoothstep(.40,.72,n*.75+n2*.3)*smoothstep(.0,.10,y);
        vec3 lit=mix(vec3(.30,.16,.25),vec3(1.35,.40,.10),pow(s,1.3)); vec3 dark=mix(vec3(.085,.075,.15),vec3(.24,.10,.13),s);
        c=mix(c,mix(lit,dark,smoothstep(.42,.75,n2*.7+n*.35)),cl*.88);
        c+=vec3(1.,.34,.07)*pow(s,22.)*.35+vec3(1.6,.75,.22)*pow(s,700.)+vec3(11.,6.5,2.8)*smoothstep(.99982,.99993,s);
        c=mix(${haze('s')},c,smoothstep(-.005,.075,d.y));
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(10, 48, 32), mat)
  mesh.frustumCulled = false
  mesh.renderOrder = -100
  return mesh
}

// Bake the sky into an environment map to reflect in glass and cars.
export function bakeEnv(renderer: THREE.WebGLRenderer, sky: Sky): THREE.Texture {
  const s = new THREE.Scene()
  const m = sky.clone()
  s.add(m)
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(50, 32).rotateX(-Math.PI / 2).translate(0, -1.2, 0),
    new THREE.MeshBasicMaterial({ color: 0x3d3544 }),
  )
  s.add(ground)
  const gen = new THREE.PMREMGenerator(renderer)
  const tex = gen.fromScene(s, 0.01).texture
  gen.dispose()
  return tex
}
