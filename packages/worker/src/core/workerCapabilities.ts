import type { WcsIoErrorInfo } from "./platformCapability.js";
import type { WcsWorkerErrorDetail } from "../types.js";

/** Stable error codes for `<wcs-worker>`. */
export const WCS_WORKER_ERROR_CODE = {
  CapabilityMissing: "capability-missing",
  InvalidArgument: "invalid-argument",
  WorkerError: "worker-error",
} as const;

/** Map a normalized `WcsWorkerErrorDetail` to `WcsIoErrorInfo`. */
export function deriveWorkerErrorInfo(error: WcsWorkerErrorDetail): WcsIoErrorInfo {
  const { name, message } = error;
  if (name === "TypeError" && message === "src is required.") {
    return { code: WCS_WORKER_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
  }
  if (name === "TypeError" || name === "ReferenceError") {
    return { code: WCS_WORKER_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
  }
  return { code: WCS_WORKER_ERROR_CODE.WorkerError, phase: "execute", recoverable: false, message };
}
