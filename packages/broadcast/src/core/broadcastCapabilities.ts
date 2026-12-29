import type { WcsIoErrorInfo } from "./platformCapability.js";
import type { WcsBroadcastErrorDetail } from "../types.js";

/** Stable error codes for `<wcs-broadcast>`. */
export const WCS_BROADCAST_ERROR_CODE = {
  CapabilityMissing: "capability-missing",
  InvalidArgument: "invalid-argument",
  BroadcastError: "broadcast-error",
} as const;

/** Map a normalized `WcsBroadcastErrorDetail` to `WcsIoErrorInfo`. */
export function deriveBroadcastErrorInfo(error: WcsBroadcastErrorDetail): WcsIoErrorInfo {
  if (error.name === "NotSupportedError") {
    return { code: WCS_BROADCAST_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message: error.message };
  }
  if (error.name === "DataCloneError") {
    return { code: WCS_BROADCAST_ERROR_CODE.InvalidArgument, phase: "execute", recoverable: false, message: error.message };
  }
  return { code: WCS_BROADCAST_ERROR_CODE.BroadcastError, phase: "execute", recoverable: false, message: error.message };
}
