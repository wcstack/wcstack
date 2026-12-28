import type { WcsIoErrorInfo } from "./platformCapability.js";

/** Stable error codes for `<wcs-ambient-light-sensor>`. */
export const WCS_AMBIENT_LIGHT_SENSOR_ERROR_CODE = {
  CapabilityMissing: "capability-missing",
  NotAllowed: "not-allowed",
  NotReadable: "not-readable",
  SensorError: "sensor-error",
} as const;

/** Map a sensor error name to `WcsIoErrorInfo`. */
export function deriveAmbientLightSensorErrorInfo(name: string, message: string): WcsIoErrorInfo {
  if (name === "unsupported") {
    return { code: WCS_AMBIENT_LIGHT_SENSOR_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
  }
  if (name === "SecurityError" || name === "NotAllowedError") {
    return { code: WCS_AMBIENT_LIGHT_SENSOR_ERROR_CODE.NotAllowed, phase: "start", recoverable: false, message };
  }
  if (name === "NotReadableError") {
    return { code: WCS_AMBIENT_LIGHT_SENSOR_ERROR_CODE.NotReadable, phase: "execute", recoverable: false, message };
  }
  return { code: WCS_AMBIENT_LIGHT_SENSOR_ERROR_CODE.SensorError, phase: "execute", recoverable: false, message };
}
