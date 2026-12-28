import type { WcsIoErrorInfo } from "./platformCapability.js";

/** Stable error codes for `<wcs-tilt>`. */
export const WCS_TILT_ERROR_CODE = {
  CapabilityMissing: "capability-missing",
  NotAllowed: "not-allowed",
  TiltError: "tilt-error",
} as const;

/** Map a tilt error detail (`{ error }`) to `WcsIoErrorInfo` (`NotAllowedError` is recoverable on user gesture). */
export function deriveTiltErrorInfo(detail: { error?: any }): WcsIoErrorInfo {
  const name: string | undefined = detail.error?.name;
  const message: string = detail.error?.message ?? String(detail.error);
  if (name === "unsupported") {
    return { code: WCS_TILT_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
  }
  if (name === "NotAllowedError") {
    return { code: WCS_TILT_ERROR_CODE.NotAllowed, phase: "start", recoverable: true, message };
  }
  return { code: WCS_TILT_ERROR_CODE.TiltError, phase: "execute", recoverable: false, message };
}
