import type { WcsIoErrorInfo } from "./platformCapability.js";

/** Stable error codes for `<wcs-screen-orientation>`. */
export const WCS_SCREEN_ORIENTATION_ERROR_CODE = {
  CapabilityMissing: "capability-missing",
  NotAllowed: "not-allowed",
  Aborted: "aborted",
  OrientationError: "orientation-error",
} as const;

/** Map a screen-orientation error discriminator (`"unsupported"` or `Error.name`) to `WcsIoErrorInfo`. */
export function deriveScreenOrientationErrorInfo(name: string | undefined, message: string): WcsIoErrorInfo {
  if (name === "unsupported") {
    return { code: WCS_SCREEN_ORIENTATION_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
  }
  if (name === "NotAllowedError" || name === "NotSupportedError" || name === "SecurityError") {
    return { code: WCS_SCREEN_ORIENTATION_ERROR_CODE.NotAllowed, phase: "execute", recoverable: false, message };
  }
  if (name === "AbortError") {
    return { code: WCS_SCREEN_ORIENTATION_ERROR_CODE.Aborted, phase: "execute", recoverable: true, message };
  }
  return { code: WCS_SCREEN_ORIENTATION_ERROR_CODE.OrientationError, phase: "execute", recoverable: false, message };
}
