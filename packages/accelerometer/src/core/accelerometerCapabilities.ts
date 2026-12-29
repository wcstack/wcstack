import type { WcsIoErrorInfo } from "./platformCapability.js";

/** Stable error codes for `<wcs-accelerometer>`. */
export const WCS_ACCELEROMETER_ERROR_CODE = {
  CapabilityMissing: "capability-missing",
  NotAllowed: "not-allowed",
  NotReadable: "not-readable",
  SensorError: "sensor-error",
} as const;

/** Map a sensor error name to `WcsIoErrorInfo` (`askRefused=true` marks iOS gesture rejection recoverable). */
export function deriveAccelerometerErrorInfo(name: string, message: string, askRefused = false): WcsIoErrorInfo {
  if (name === "unsupported") {
    return { code: WCS_ACCELEROMETER_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
  }
  if (name === "SecurityError" || name === "NotAllowedError") {
    return { code: WCS_ACCELEROMETER_ERROR_CODE.NotAllowed, phase: "start", recoverable: askRefused, message };
  }
  if (name === "NotReadableError") {
    return { code: WCS_ACCELEROMETER_ERROR_CODE.NotReadable, phase: "execute", recoverable: false, message };
  }
  return { code: WCS_ACCELEROMETER_ERROR_CODE.SensorError, phase: "execute", recoverable: false, message };
}
