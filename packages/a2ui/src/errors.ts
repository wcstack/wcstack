/** The `code`s of an A2UI `error` message this renderer sends (the specification's "error"). */
type A2uiErrorCode = "VALIDATION_FAILED" | "INTEGRITY_ERROR" | "CATALOG_NOT_FOUND" | "EXPRESSION_ERROR";

/** What is wrong with what the agent wrote, and where: `path` is a JSON Pointer into the message's payload. */
export class A2uiError extends Error {
  readonly code: A2uiErrorCode;
  readonly path: string;
  constructor(code: A2uiErrorCode, path: string, message: string) {
    super(message);
    this.code = code;
    this.path = path;
  }
}

export const invalid = (path: string, message: string): never => {
  throw new A2uiError("VALIDATION_FAILED", path, message);
};
