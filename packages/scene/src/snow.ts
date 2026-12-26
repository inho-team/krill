// Snow that falls only around the camera.
import * as THREE from 'three'
import { rng } from './world.js'

export function makeSnow(n: number) {
  const random = rng(5)
  const g = new THREE.BufferGeometry()
  g.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      Array.from({ length: n * 3 }, () => random()),
      3,
    ),
  )
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uTime: { value: 0 }, uPx: { value: 1 } },
    vertexShader: `uniform float uTime,uPx; varying float vA;
      void main(){ vec3 B=vec3(46.,24.,46.); float k=fract(position.x*91.7);
        vec3 p=position*B; p.y-=uTime*(1.1+k*.9); p.x+=sin(uTime*.7+k*40.)*.6+uTime*.5; p.z+=cos(uTime*.6+k*30.)*.6;
        p=mod(p-cameraPosition+B*.5,B)-B*.5+cameraPosition; vec4 v=viewMatrix*vec4(p,1.);
        gl_Position=projectionMatrix*v; gl_PointSize=min(uPx*(.018+.022*k)/max(-v.z,.4),uPx*.018); vA=smoothstep(23.,12.,-v.z)*smoothstep(.5,2.5,-v.z)*step(0.,p.y); }`,
    fragmentShader: `varying float vA; void main(){ float d=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(vec3(1.05,.92,.9),smoothstep(1.,.2,d)*vA*.72); }`,
  })
  const p = new THREE.Points(g, mat)
  p.frustumCulled = false
  p.renderOrder = 10
  return p
}
