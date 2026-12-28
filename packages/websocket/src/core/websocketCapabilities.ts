import type { WcsIoErrorInfo } from "./platformCapability.js";

/** Stable error codes for `<wcs-ws>`. */
export const WCS_WEBSOCKET_ERROR_CODE = {
  InvalidArgument: "invalid-argument",
  InvalidState: "invalid-state",
  ConnectionError: "connection-error",
} as const;

/** Map a WebSocket error and caller-supplied code discriminator to `WcsIoErrorInfo`. */
export function deriveWebSocketErrorInfo(error: unknown, code: string): WcsIoErrorInfo {
  const raw = (error as { message?: unknown }).message;
  const message = typeof raw === "string" ? raw : "WebSocket connection error";

  if (code === WCS_WEBSOCKET_ERROR_CODE.InvalidArgument) {
    return { code: WCS_WEBSOCKET_ERROR_CODE.InvalidArgument, phase: "start", recoverable: false, message };
  }
  if (code === WCS_WEBSOCKET_ERROR_CODE.InvalidState) {
    return { code: WCS_WEBSOCKET_ERROR_CODE.InvalidState, phase: "execute", recoverable: false, message };
  }
  return { code: WCS_WEBSOCKET_ERROR_CODE.ConnectionError, phase: "execute", recoverable: true, message };
}
