import { describe, expect, it } from "vitest";
import { classify, transition, type CycleObservation } from "../src/lib/monitor.js";

const obs = (over: Partial<CycleObservation> = {}): CycleObservation => ({
  composeOk: true,
  running: 2,
  healthOk: null,
  latencyMs: null,
  httpStatus: null,
  ...over,
});

describe("classify", () => {
  it("running containers with healthy check -> up", () => {
    expect(classify(obs({ healthOk: true }))).toBe("up");
  });

  it("running containers with unknown health -> up", () => {
    expect(classify(obs({ healthOk: null }))).toBe("up");
  });

  it("zero running containers -> down", () => {
    expect(classify(obs({ running: 0, healthOk: true }))).toBe("down");
  });

  it("failed compose invocation -> down", () => {
    expect(classify(obs({ composeOk: false }))).toBe("down");
  });

  it("down beats degraded when compose fails and health fails", () => {
    expect(classify(obs({ composeOk: false, healthOk: false }))).toBe("down");
  });

  it("running containers with failing health check -> degraded", () => {
    expect(classify(obs({ healthOk: false }))).toBe("degraded");
  });
});

describe("transition", () => {
  it("first observation never fires", () => {
    expect(transition("unknown", "up")).toBe("none");
    expect(transition("unknown", "degraded")).toBe("none");
    expect(transition("unknown", "down")).toBe("none");
    expect(transition("unknown", "unknown")).toBe("none");
  });

  it("same state -> none", () => {
    expect(transition("up", "up")).toBe("none");
    expect(transition("degraded", "degraded")).toBe("none");
    expect(transition("down", "down")).toBe("none");
  });

  it("anything -> up heals", () => {
    expect(transition("down", "up")).toBe("healed");
    expect(transition("degraded", "up")).toBe("healed");
  });

  it("up -> anything breaks", () => {
    expect(transition("up", "down")).toBe("broke");
    expect(transition("up", "degraded")).toBe("broke");
  });

  it("degraded <-> down just changes", () => {
    expect(transition("degraded", "down")).toBe("changed");
    expect(transition("down", "degraded")).toBe("changed");
  });
});
