import type { RunMode } from "@codex-local/shared";

export class LaunchRunMode {
  #value: RunMode | null = null;

  get value(): RunMode | null {
    return this.#value;
  }

  select(requested: RunMode): RunMode {
    if (this.#value && this.#value !== requested) {
      throw new RunModeLockedError();
    }
    this.#value = requested;
    return this.#value;
  }
}

export class RunModeLockedError extends Error {
  constructor() {
    super("Run mode is locked until the controller restarts.");
    this.name = "RunModeLockedError";
  }
}
