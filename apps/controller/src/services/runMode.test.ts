import { describe, expect, it } from "vitest";
import { LaunchRunMode, RunModeLockedError } from "./runMode.js";

describe("launch run mode", () => {
  it("starts unselected and accepts an idempotent launch choice", () => {
    const launchMode = new LaunchRunMode();
    expect(launchMode.value).toBeNull();
    expect(launchMode.select("straight-through")).toBe("straight-through");
    expect(launchMode.select("straight-through")).toBe("straight-through");
  });

  it("rejects mode changes until a new controller instance is created", () => {
    const launchMode = new LaunchRunMode();
    launchMode.select("approval-driven");
    expect(() => launchMode.select("straight-through")).toThrow(RunModeLockedError);
  });

  it("accepts super-straight-through as a launch-scoped choice", () => {
    const launchMode = new LaunchRunMode();
    expect(launchMode.select("super-straight-through")).toBe("super-straight-through");
    expect(launchMode.select("super-straight-through")).toBe("super-straight-through");
    expect(() => launchMode.select("straight-through")).toThrow(RunModeLockedError);
  });
});
