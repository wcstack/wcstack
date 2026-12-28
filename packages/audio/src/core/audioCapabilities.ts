import type { WcsIoErrorInfo } from "./platformCapability.js";

/** Stable error codes for `<wcs-audio>`. */
export const WCS_AUDIO_ERROR_CODE = {
  CapabilityMissing: "capability-missing",
  NotAllowed: "not-allowed",
  ContextError: "context-error",
} as const;

/** Map an AudioContext error discriminator (`"unsupported"` or `Error.name`) to `WcsIoErrorInfo`. */
export function deriveAudioErrorInfo(name: string | undefined, message: string): WcsIoErrorInfo {
  if (name === "unsupported") {
    return { code: WCS_AUDIO_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
  }
  if (name === "NotAllowedError") {
    return { code: WCS_AUDIO_ERROR_CODE.NotAllowed, phase: "start", recoverable: true, message };
  }
  return { code: WCS_AUDIO_ERROR_CODE.ContextError, phase: "execute", recoverable: true, message };
}
