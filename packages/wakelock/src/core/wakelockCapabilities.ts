import type { WcsIoErrorInfo } from "./platformCapability.js";

/** Stable error codes for `<wcs-wakelock>`. */
export const WCS_WAKELOCK_ERROR_CODE = {
  NotAllowed: "not-allowed",
  WakeLockError: "wakelock-error",
} as const;

/** Map a normalized `request()` rejection to `WcsIoErrorInfo` (unsupported is a silent no-op). */
export function deriveWakeLockErrorInfo(error: Error): WcsIoErrorInfo {
  if (error.name === "NotAllowedError") {
    return { code: WCS_WAKELOCK_ERROR_CODE.NotAllowed, phase: "start", recoverable: false, message: error.message };
  }
  return { code: WCS_WAKELOCK_ERROR_CODE.WakeLockError, phase: "execute", recoverable: false, message: error.message };
}
