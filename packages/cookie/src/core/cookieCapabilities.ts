import type { WcsIoErrorInfo } from "./platformCapability.js";

/** Stable error codes of `errorInfo` (public keys: they do not change). */
export const WCS_COOKIE_ERROR_CODE = {
  /** The document may not read cookies (`SecurityError`: a sandboxed frame without `allow-same-origin`). */
  NotAllowed: "not-allowed",
  /** `decode` was asked for, and the value is not percent-encoded UTF-8. */
  InvalidData: "invalid-data",
} as const;

export function cookieErrorInfo(code: string, message: string): WcsIoErrorInfo {
  return { code, phase: code === WCS_COOKIE_ERROR_CODE.InvalidData ? "decode" : "execute", recoverable: false, message };
}
