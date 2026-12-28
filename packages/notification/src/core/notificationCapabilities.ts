import type { WcsIoErrorInfo } from "./platformCapability.js";
import type { WcsNotifyErrorDetail } from "../types.js";

/** Stable error codes for `<wcs-notify>`. */
export const WCS_NOTIFY_ERROR_CODE = {
  CapabilityMissing: "capability-missing",
  NotAllowed: "not-allowed",
  InvalidArgument: "invalid-argument",
  ShowFailed: "show-failed",
  NoServiceWorker: "no-service-worker",
  NotifyError: "notify-error",
} as const;

/** Map a `NotificationCore` error detail (`{ error, message }`) to `WcsIoErrorInfo`. */
export function deriveNotifyErrorInfo(error: WcsNotifyErrorDetail): WcsIoErrorInfo {
  const { error: code, message } = error;
  switch (code) {
    case "unsupported":
      return { code: WCS_NOTIFY_ERROR_CODE.CapabilityMissing, phase: "probe", recoverable: false, message };
    case "not-granted":
      return { code: WCS_NOTIFY_ERROR_CODE.NotAllowed, phase: "start", recoverable: false, message };
    case "invalid-title":
      return { code: WCS_NOTIFY_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
    case "show-failed":
      return { code: WCS_NOTIFY_ERROR_CODE.ShowFailed, phase: "execute", recoverable: false, message };
    case "no-service-worker":
      return { code: WCS_NOTIFY_ERROR_CODE.NoServiceWorker, phase: "execute", recoverable: false, message };
    default:
      return { code: WCS_NOTIFY_ERROR_CODE.NotifyError, phase: "execute", recoverable: false, message };
  }
}
