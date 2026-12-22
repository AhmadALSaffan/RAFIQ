/**
 * The photographic finish of a 3D layer, on the GPU: the picture is rendered in high dynamic
 * range into a multisampled buffer, then
 *   ambient occlusion (GTAO: contact shadows in corners and where things touch),
 *   depth of field (a lens focused on a distance or an object, the rest out of focus),
 *   bloom (only what is brighter than white glows, as on a camera sensor),
 *   tone mapping (ACES / AgX / Neutral: highlights roll off instead of clipping),
 *   colour grading (contrast, saturation, warmth, tint, lifted shadows, a film look),
 * and, for motion blur, several moments inside the shutter are averaged into one frame.
 *
 * Every step keeps the layer's transparency, so the layers below still show through, and
 * every step is optional: a scene that asks for none of them costs one extra copy.
 */

import * as THREE from "three";
import { BokehPass } from "three/examples/jsm/postprocessing/BokehPass.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { FullScreenQuad } from "three/examples/jsm/postprocessing/Pass.js";
import type { Grade3, Post3 } from "../types";

export type Tone3 = "aces" | "agx" | "neutral" | "filmic" | "none";

export const TONE: Record<Tone3, THREE.ToneMapping> = {
  aces: THREE.ACESFilmicToneMapping,
  agx: THREE.AgXToneMapping,
  neutral: THREE.NeutralToneMapping,
  filmic: THREE.CineonToneMapping,
  none: THREE.NoToneMapping,
};

/** Ready-made grades (a look), each a starting point the scene's own numbers adjust. */
export const LOOKS: Record<NonNullable<Grade3["look"]>, Required<Omit<Grade3, "look">>> = {
  natural: { contrast: 1.04, saturation: 1.02, warmth: 0, tint: 0, lift: 0, gain: 1 },
  cinematic: { contrast: 1.12, saturation: 0.92, warmth: 0.05, tint: -0.02, lift: 0.015, gain: 1.02 },
  "teal-orange": { contrast: 1.14, saturation: 1.08, warmth: 0.12, tint: -0.06, lift: 0.01, gain: 1.02 },
  "warm-film": { contrast: 1.06, saturation: 0.95, warmth: 0.16, tint: 0.02, lift: 0.03, gain: 0.98 },
  "cool-night": { contrast: 1.1, saturation: 0.85, warmth: -0.18, tint: 0.03, lift: 0.01, gain: 1 },
  "bleach-bypass": { contrast: 1.25, saturation: 0.6, warmth: 0, tint: 0, lift: 0, gain: 1.03 },
  documentary: { contrast: 1.02, saturation: 0.97, warmth: 0.03, tint: 0, lift: 0.02, gain: 1 },
};

export function gradeOf(g: Grade3 | undefined): Required<Omit<Grade3, "look">> | null {
  if (!g) return null;
  const base = LOOKS[g.look ?? "natural"] ?? LOOKS.natural;
  return {
    contrast: g.contrast ?? base.contrast,
    saturation: g.saturation ?? base.saturation,
    warmth: g.warmth ?? base.warmth,
    tint: g.tint ?? base.tint,
    lift: g.lift ?? base.lift,
    gain: g.gain ?? base.gain,
  };
}

/** Display-referred grade. The buffer holds colour multiplied by alpha (transparent edges),
 *  so it is divided out before grading and put back after. */
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    contrast: { value: 1 },
    saturation: { value: 1 },
    warmth: { value: 0 },
    tint: { value: 0 },
    lift: { value: 0 },
    gain: { value: 1 },
    chroma: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float contrast, saturation, warmth, tint, lift, gain, chroma;
    varying vec2 vUv;
    vec4 sampleAt(vec2 uv) { return texture2D(tDiffuse, uv); }
    void main() {
      vec4 src = sampleAt(vUv);
      // a touch of lateral chromatic aberration toward the frame's edges (lens realism)
      if (chroma > 0.0) {
        vec2 d = (vUv - 0.5) * chroma * 0.006;
        src.r = sampleAt(vUv + d).r;
        src.b = sampleAt(vUv - d).b;
      }
      float a = src.a;
      if (a <= 0.0001) { gl_FragColor = src; return; }
      vec3 c = src.rgb / a;
      // white balance: warm = more red, less blue; tint = green ↔ magenta
      c *= vec3(1.0 + warmth * 0.5, 1.0 - tint * 0.4, 1.0 - warmth * 0.5);
      // lift (shadows) and gain (highlights)
      c = c * gain + lift * (1.0 - c);
      // contrast around mid-grey, in a perceptual space (the buffer is already sRGB)
      c = (c - 0.5) * contrast + 0.5;
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, saturation);
      gl_FragColor = vec4(clamp(c, 0.0, 1.0) * a, a);
    }`,
};

/** Running average of the frames inside the shutter (motion blur). */
const AccumShader = {
  uniforms: { tNew: { value: null as THREE.Texture | null }, tOld: { value: null as THREE.Texture | null }, weight: { value: 1 } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tNew; uniform sampler2D tOld; uniform float weight; varying vec2 vUv;
    void main() { gl_FragColor = mix(texture2D(tOld, vUv), texture2D(tNew, vUv), weight); }`,
};

const CopyShader = {
  uniforms: { tDiffuse: { value: null as THREE.Texture | null } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */ `uniform sampler2D tDiffuse; varying vec2 vUv; void main() { gl_FragColor = texture2D(tDiffuse, vUv); }`,
};

export interface PostFrame {
  /** Where the lens focuses, in world units from the camera (DOF). */
  focus?: number;
}

/** The finish for one 3D layer: its own buffers, for its own scene and camera. */
export class PostChain {
  private composer: EffectComposer;
  private render: RenderPass;
  private ao: GTAOPass | null = null;
  private dof: BokehPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private grade: ShaderPass | null = null;
  private output: OutputPass;
  private accum: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget] | null = null;
  private accumQuad: FullScreenQuad | null = null;
  private copyQuad: FullScreenQuad;
  private width = 0;
  private height = 0;

  constructor(
    private renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    private post: Post3,
  ) {
    const target = new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, target);
    this.composer.renderToScreen = false;
    this.render = new RenderPass(scene, camera);
    this.composer.addPass(this.render);
    const aoAmount = post.ao ?? 0;
    if (aoAmount > 0) {
      this.ao = new GTAOPass(scene, camera, 2, 2);
      this.ao.output = GTAOPass.OUTPUT.Default;
      this.ao.blendIntensity = Math.min(1, aoAmount);
      this.ao.updateGtaoMaterial({ radius: post.aoRadius ?? 0.6, distanceExponent: 1.4, thickness: 1.5, scale: 1, samples: 16 });
      this.ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
      this.composer.addPass(this.ao);
    }
    if (post.dof && (post.dof.amount ?? 0.5) > 0) {
      this.dof = new BokehPass(scene, camera, { focus: 6, aperture: 0.003, maxblur: 0.012 });
      // keep the averaged alpha: the stock shader makes every pixel opaque
      const mat = (this.dof as unknown as { materialBokeh: THREE.ShaderMaterial }).materialBokeh;
      mat.fragmentShader = mat.fragmentShader.replace("gl_FragColor.a = 1.0;", "");
      mat.needsUpdate = true;
      this.composer.addPass(this.dof);
    }
    const bloom = post.bloom ?? 0;
    if (bloom > 0.01) {
      // strength, radius, threshold (linear light: 1 = white; only real highlights glow)
      this.bloom = new UnrealBloomPass(new THREE.Vector2(2, 2), Math.min(3, bloom) * 0.8, 0.2, post.bloomThreshold ?? 0.8);
      // a soft knee: only the light above the threshold glows (the stock pass lets a pixel's
      // whole colour through once it crosses it, so anything bright turned into haze)
      const hp = (this.bloom as unknown as { materialHighPassFilter: THREE.ShaderMaterial }).materialHighPassFilter;
      hp.fragmentShader = hp.fragmentShader.replace(
        "gl_FragColor = mix( outputColor, texel, alpha );",
        "gl_FragColor = texel * ( max( v - luminosityThreshold, 0.0 ) / max( v, 1e-4 ) );",
      );
      hp.needsUpdate = true;
      this.composer.addPass(this.bloom);
    }
    this.output = new OutputPass();
    this.composer.addPass(this.output);
    const g = gradeOf(post.grade);
    if (g || post.chroma) {
      this.grade = new ShaderPass(GradeShader);
      const u = this.grade.uniforms;
      const v = g ?? LOOKS.natural;
      u.contrast.value = v.contrast;
      u.saturation.value = v.saturation;
      u.warmth.value = v.warmth;
      u.tint.value = v.tint;
      u.lift.value = v.lift;
      u.gain.value = v.gain;
      u.chroma.value = post.chroma ?? 0;
      this.composer.addPass(this.grade);
    }
    this.copyQuad = new FullScreenQuad(new THREE.ShaderMaterial({ ...CopyShader, uniforms: THREE.UniformsUtils.clone(CopyShader.uniforms), depthTest: false, depthWrite: false, blending: THREE.NoBlending }));
  }

  private resize(w: number, h: number) {
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.composer.setSize(w, h);
    for (const t of this.accum ?? []) t.setSize(w, h);
  }

  /** Renders `frames` moments (motion blur when more than one) and puts the result on the
   *  renderer's canvas. `pose(i)` sets the scene and camera to moment i before each. */
  draw(w: number, h: number, frames: number, pose: (i: number) => PostFrame) {
    this.resize(w, h);
    const r = this.renderer;
    const n = Math.max(1, frames);
    let result: THREE.Texture | null = null;
    for (let i = 0; i < n; i++) {
      const at = pose(i);
      if (this.dof) {
        const u = this.dof.uniforms as Record<string, THREE.IUniform>;
        const amount = Math.min(1, Math.max(0, this.post.dof?.amount ?? 0.5));
        u.focus.value = at.focus ?? 6;
        // a wider aperture blurs more; scaled to the focus distance so it reads alike near and far
        u.aperture.value = (0.0006 + amount * 0.006) / Math.max(0.5, (at.focus ?? 6) / 6);
        u.maxblur.value = 0.004 + amount * 0.016;
      }
      this.composer.render();
      const frame = this.composer.readBuffer.texture;
      if (n === 1) {
        result = frame;
        break;
      }
      if (!this.accum) {
        const make = () => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType });
        this.accum = [make(), make()];
        this.accumQuad = new FullScreenQuad(new THREE.ShaderMaterial({ ...AccumShader, uniforms: THREE.UniformsUtils.clone(AccumShader.uniforms), depthTest: false, depthWrite: false, blending: THREE.NoBlending }));
      }
      const [read, write] = this.accum;
      const mat = this.accumQuad!.material as THREE.ShaderMaterial;
      mat.uniforms.tNew.value = frame;
      mat.uniforms.tOld.value = read.texture;
      mat.uniforms.weight.value = 1 / (i + 1);
      r.setRenderTarget(write);
      this.accumQuad!.render(r);
      this.accum = [write, read];
      result = write.texture;
    }
    // the picture onto the canvas, as it is (already tone mapped and in sRGB)
    (this.copyQuad.material as THREE.ShaderMaterial).uniforms.tDiffuse.value = result;
    r.setRenderTarget(null);
    r.setViewport(0, 0, w, h);
    this.copyQuad.render(r);
  }

  dispose() {
    this.composer.dispose();
    this.ao?.dispose();
    this.dof?.dispose();
    this.bloom?.dispose();
    this.grade?.dispose();
    this.output.dispose();
    for (const t of this.accum ?? []) t.dispose();
    this.accumQuad?.dispose();
    (this.accumQuad?.material as THREE.Material | undefined)?.dispose();
    this.copyQuad.dispose();
    (this.copyQuad.material as THREE.Material).dispose();
  }
}
