import { IGuardCancel } from "./types";

export class GuardCancel extends Error implements IGuardCancel {
  fallbackPath: string;

  /** guard 関数が投げた（または reject した）ときの、その中身。runGuardPhase が報告する */
  failure?: { readonly error: unknown };

  constructor(message: string, fallbackPath: string, failure?: { readonly error: unknown }) {
    super(message);
    this.fallbackPath = fallbackPath;
    if (failure !== undefined) this.failure = failure;
  }
}