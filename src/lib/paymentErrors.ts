// Reads the answer of a payment edge function that failed. While online payments are switched off
// the server answers HTTP 503 {"error": "...", "code": "PAYMENTS_UNAVAILABLE"}; that must show a
// clear "not available" state rather than a generic failure.
export const PAYMENTS_UNAVAILABLE_MESSAGE = "Online payments are not available right now.";

export const paymentErrorInfo = async (
  error: unknown,
  fallback: string,
): Promise<{ message: string; unavailable: boolean; code?: string }> => {
  try {
    const err = error as { context?: Response };
    if (err?.context && typeof err.context.json === "function") {
      const body = await err.context.json();
      const code = typeof body?.code === "string" ? body.code : undefined;
      if (code === "PAYMENTS_UNAVAILABLE") return { message: PAYMENTS_UNAVAILABLE_MESSAGE, unavailable: true, code };
      const message = body?.message ? String(body.message) : body?.error ? String(body.error) : fallback;
      return { message, unavailable: false, code };
    }
  } catch {
    // fall through to fallback
  }
  return { message: fallback, unavailable: false };
};
