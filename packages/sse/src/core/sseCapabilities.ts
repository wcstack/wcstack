import type { WcsIoErrorInfo } from "./platformCapability.js";

/** Stable error codes for `<wcs-sse>`. */
export const WCS_SSE_ERROR_CODE = {
  InvalidArgument: "invalid-argument",
  ConnectionError: "connection-error",
} as const;

/** Discriminator for SSE failure paths (raw EventSource `error` events carry no status). */
export type WcsSseErrorKind =
  | "invalid-argument"
  | "connection-start"
  | "connection-transient"
  | "connection-fatal";

/** Map an SSE failure discriminator to `WcsIoErrorInfo` (`connection-transient` is recoverable). */
export function deriveSseErrorInfo(kind: WcsSseErrorKind, message: string): WcsIoErrorInfo {
  if (kind === "invalid-argument") {
    return { code: WCS_SSE_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
  }
  if (kind === "connection-start") {
    return { code: WCS_SSE_ERROR_CODE.ConnectionError, phase: "start", recoverable: false, message };
  }
  if (kind === "connection-transient") {
    return { code: WCS_SSE_ERROR_CODE.ConnectionError, phase: "execute", recoverable: true, message };
  }
  return { code: WCS_SSE_ERROR_CODE.ConnectionError, phase: "execute", recoverable: false, message };
}
