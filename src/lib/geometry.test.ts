import { describe, expect, it } from "vitest";
import { fitCentered } from "./geometry";

const view = { x: 100, y: 50, w: 1000, h: 500 };

describe("fitCentered", () => {
  it("keeps a small image at its size and centers it", () => {
    expect(fitCentered(200, 100, view)).toEqual({ x: 500, y: 250, w: 200, h: 100 });
  });

  it("shrinks a wide image to 80% of the view width", () => {
    expect(fitCentered(4000, 400, view)).toEqual({ x: 200, y: 260, w: 800, h: 80 });
  });

  it("shrinks a tall image to 80% of the view height", () => {
    expect(fitCentered(100, 1000, view)).toEqual({ x: 580, y: 100, w: 40, h: 400 });
  });

  it("returns the input size when the image has no area", () => {
    expect(fitCentered(0, 0, view)).toEqual({ x: 600, y: 300, w: 0, h: 0 });
  });
});
