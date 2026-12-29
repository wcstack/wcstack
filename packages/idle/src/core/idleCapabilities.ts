import type { WcsIoErrorInfo } from "./platformCapability.js";

/** Stable error codes for `<wcs-idle>`. */
export const WCS_IDLE_ERROR_CODE = {
  CapabilityMissing: "capability-missing",
  NotAllowed: "not-allowed",
  IdleError: "idle-error",
} as const;

/** Map an idle error discriminator (`"unsupported"` or caught `Error.name`) to `WcsIoErrorInfo`. */
export function deriveIdleErrorInfo(name: string | undefined, message: string): WcsIoErrorInfo {
  if (name === "unsupported") {
    return { code: WCS_IDLE_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
  }
  if (name === "NotAllowedError") {
    return { code: WCS_IDLE_ERROR_CODE.NotAllowed, phase: "start", recoverable: false, message };
  }
  return { code: WCS_IDLE_ERROR_CODE.IdleError, phase: "execute", recoverable: false, message };
}
