import type { WcsIoErrorInfo } from "./platformCapability.js";

/** Stable error codes for `<wcs-midi>`. */
export const WCS_MIDI_ERROR_CODE = {
  CapabilityMissing: "capability-missing",
  NotAllowed: "not-allowed",
  AccessError: "access-error",
  SendFailed: "send-failed",
} as const;

/** Map a Web MIDI error discriminator (`"unsupported"`, `"send"`, or `Error.name`) to `WcsIoErrorInfo`. */
export function deriveMidiErrorInfo(name: string | undefined, message: string): WcsIoErrorInfo {
  if (name === "unsupported") {
    return { code: WCS_MIDI_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
  }
  if (name === "send") {
    return { code: WCS_MIDI_ERROR_CODE.SendFailed, phase: "execute", recoverable: true, message };
  }
  if (name === "SecurityError" || name === "NotAllowedError") {
    return { code: WCS_MIDI_ERROR_CODE.NotAllowed, phase: "start", recoverable: false, message };
  }
  return { code: WCS_MIDI_ERROR_CODE.AccessError, phase: "start", recoverable: true, message };
}
