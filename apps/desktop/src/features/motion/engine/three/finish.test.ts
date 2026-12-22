import { describe, expect, it } from "vitest";
import { finishFor, looksReal, sunDirection } from "./player";
import { LOOKS, gradeOf } from "./post";

describe("3D finish", () => {
  it("leaves a scene without a quality on the plain render", () => {
    expect(finishFor({}, false)).toBeNull();
    expect(finishFor({ quality: "standard", post: { bloom: 1 } }, false)).toBeNull();
  });

  it("gives anything real (a loaded model, a mapped planet, a panorama) the finish by default", () => {
    expect(looksReal({ objects: [{ kind: "group", children: [{ kind: "model", asset: "voyager" }] }] })).toBe(true);
    expect(looksReal({ objects: [{ kind: "sphere", texture: "earth" }] })).toBe(true);
    expect(looksReal({ environment: { map: "pano" } })).toBe(true);
    expect(looksReal({ objects: [{ kind: "text3d", text: "رفيق" }] })).toBe(false);
    expect(finishFor({ objects: [{ kind: "model", asset: "voyager" }] }, false)).not.toBeNull();
    expect(finishFor({ quality: "standard", objects: [{ kind: "model", asset: "voyager" }] }, false)).toBeNull();
  });

  it("turns occlusion on at high unless the scene turns it off", () => {
    expect(finishFor({ quality: "high" }, false)?.post.ao).toBe(0.45);
    expect(finishFor({ quality: "high", post: { ao: 0 } }, false)?.post.ao).toBe(0);
  });

  it("averages moments for motion blur only when exporting, and supersamples only at ultra", () => {
    const blur = { post: { motionBlur: 0.5 } };
    expect(finishFor({ quality: "high", ...blur }, false)).toMatchObject({ frames: 6, supersample: 1 });
    expect(finishFor({ quality: "ultra", ...blur }, false)).toMatchObject({ frames: 12, supersample: 2 });
    // playing: one moment, no supersampling
    expect(finishFor({ quality: "ultra", ...blur }, true)).toMatchObject({ frames: 1, supersample: 1 });
    expect(finishFor({ quality: "ultra" }, false)?.frames).toBe(1);
  });

  it("starts a grade from its look and takes the scene's own numbers over it", () => {
    expect(gradeOf(undefined)).toBeNull();
    expect(gradeOf({ look: "cinematic" })).toEqual(LOOKS.cinematic);
    expect(gradeOf({ look: "cool-night", warmth: 0.1 })).toMatchObject({ warmth: 0.1, saturation: LOOKS["cool-night"].saturation });
  });

  it("puts the sun up in the sky for a positive elevation", () => {
    expect(sunDirection([30, 0]).y).toBeCloseTo(0.5);
    expect(sunDirection([90, 0]).y).toBeCloseTo(1);
  });
});
