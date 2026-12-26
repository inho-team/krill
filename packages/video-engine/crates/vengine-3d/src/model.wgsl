struct Pose { world: mat4x4<f32>, normal: mat3x3<f32>, };
struct Frame {
    camera: mat4x4<f32>,
    sun: mat4x4<f32>,
    eye_time: vec4<f32>,
    light: vec4<f32>,
    cinema: vec4<f32>,
    poses: array<Pose,128>,
};
@group(0) @binding(0) var<uniform> f: Frame;
@group(0) @binding(1) var shadow: texture_depth_2d;
@group(0) @binding(2) var shadow_filter: sampler_comparison;
@group(1) @binding(0) var hdr: texture_2d<f32>;
@group(1) @binding(1) var linear_sampler: sampler;
fn environment(d:vec3<f32>,blur:f32)->vec3<f32>{
    let uv=vec2<f32>(atan2(d.y,d.x)/6.2831853+0.5,acos(clamp(d.z,-1.,1.))/3.14159265);
    return textureSampleLevel(hdr,linear_sampler,uv,blur*f32(textureNumLevels(hdr)-1u)).rgb;
}
@group(2) @binding(0) var paint: texture_2d<f32>;
@group(2) @binding(1) var paint_sampler: sampler;
@group(2) @binding(2) var mr: texture_2d<f32>;
@group(2) @binding(3) var mr_sampler: sampler;
@group(2) @binding(4) var bumps: texture_2d<f32>;
@group(2) @binding(5) var bumps_sampler: sampler;
@group(2) @binding(6) var<uniform> params: vec4<f32>;
struct Vertex {
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec3<f32>,
    @location(3) material: vec2<f32>,
    @location(4) part: u32,
    @location(5) uv:vec2<f32>,
};
struct Pixel {
    // See-through parts draw depth first and then color at the same depth. Both passes must give exactly the same position.
    @invariant @builtin(position) clip: vec4<f32>,
    @location(0) world: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) color: vec3<f32>,
    @location(3) material: vec2<f32>,
    @location(4) uv:vec2<f32>,
};
@vertex fn depth(v: Vertex) -> @builtin(position) vec4<f32> {
    return f.sun * (f.poses[v.part].world * vec4<f32>(v.position,1.));
}
@vertex fn project(v: Vertex) -> Pixel {
    let p = (f.poses[v.part].world * vec4<f32>(v.position,1.)).xyz;
    return Pixel(f.camera * vec4<f32>(p,1.), p, normalize(f.poses[v.part].normal * v.normal), v.color, v.material,v.uv);
}
@fragment fn shade(i: Pixel) -> @location(0) vec4<f32> {
    let pigment=pow(i.color,vec3<f32>(2.2))*textureSample(paint,paint_sampler,i.uv).rgb;
    let surface=textureSample(mr,mr_sampler,i.uv);
    var n=normalize(i.normal);
    let dx=dpdx(i.world);
    let dy=dpdy(i.world);
    let du=dpdx(i.uv);
    let dv=dpdy(i.uv);
    let det=du.x*dv.y-dv.x*du.y;
    let bump=textureSample(bumps,bumps_sampler,i.uv).xyz*2.-1.;
    if params.x!=0. && abs(det)>1e-12 {
        let tangent=normalize((dx*dv.y-dy*du.y)*sign(det));
        let bitangent=normalize((dy*du.x-dx*dv.x)*sign(det));
        n=normalize(n*bump.z+params.x*(tangent*bump.x+bitangent*bump.y));
    }
    let l = f.light.xyz;
    let v = normalize(select(f.eye_time.xyz - i.world, f.eye_time.xyz, f.light.w > 0.5));
    let h = normalize(l+v);
    let nl = max(dot(n,l),0.);
    let q = (f.sun * vec4<f32>(i.world,1.)).xyz;
    let uv = q.xy * vec2<f32>(0.5,-0.5) + 0.5;
    let visibility = textureSampleCompare(shadow, shadow_filter, uv, q.z - 0.0006 - (1.-nl)*0.001);
    let metal = i.material.x*surface.b;
    let rough = i.material.y*surface.g;
    if f.cinema.x>0. {
        var shadow_sum=0.;
        for(var x=-1;x<=1;x++){
            for(var y=-1;y<=1;y++){
                let off=vec2<f32>(f32(x),f32(y))*f.cinema.y/vec2<f32>(textureDimensions(shadow));
                shadow_sum+=textureSampleCompareLevel(shadow,shadow_filter,uv+off,q.z-0.0006-(1.-nl)*0.001);
            }
        }
        let albedo=pigment;
        let f0=mix(vec3<f32>(0.04),albedo,metal);
        let nv=max(dot(n,v),0.001);
        let nh=max(dot(n,h),0.);
        let vh=clamp(dot(v,h),0.,1.);
        let fresnel=f0+(1.-f0)*pow(1.-vh,5.);
        let a2=pow(max(rough,0.08),4.);
        let denom=nh*nh*(a2-1.)+1.;
        let distribution=a2/(3.141593*denom*denom);
        let k=(rough+1.)*(rough+1.)*0.125;
        let vis=0.25/((nv*(1.-k)+k)*(nl*(1.-k)+k));
        let diffuse=(1.-fresnel)*(1.-metal)*albedo;
        let direct=(diffuse/3.141593+distribution*vis*fresnel)*nl*(shadow_sum/9.)*3.6;
        let env_f=f0+(max(vec3<f32>(1.-rough),f0)-f0)*pow(max(0.,1.-nv),5.);
        let indirect=diffuse*environment(n,0.81)+env_f*environment(reflect(-v,n),rough*0.86);
        let x=(direct+indirect)*f.cinema.x;
        let tone=clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),vec3<f32>(0.),vec3<f32>(1.));
        return vec4<f32>(pow(tone,vec3<f32>(1./2.2)),1.);
    }
    let spec = pow(max(dot(n,h),0.), mix(180.,6.,rough));
    let rim = pow(1.-clamp(dot(n,v),0.,1.),3.);
    let base = pigment;
    let sky = mix(vec3<f32>(0.17,0.18,0.22),vec3<f32>(0.52,0.59,0.68),n.z*0.5+0.5);
    let reflection = reflect(-v,n);
    let strip = smoothstep(0.45,0.7,reflection.z) * (1.-smoothstep(0.77,0.99,reflection.z));
    let fill = base * (sky*(1.-metal*0.5) + metal*strip);
    let key = base * nl * (0.88-metal*0.48) + spec*mix(vec3<f32>(0.18),base,metal)*(1.5-rough);
    let rgb = fill + key*visibility + vec3<f32>(0.25,0.36,0.48)*rim*(1.-rough*0.6);
    return vec4<f32>(pow(max(rgb,vec3<f32>(0.)),vec3<f32>(1./2.2)),1.);
}
