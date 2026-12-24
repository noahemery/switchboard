/** Shared placeholder response for API routes whose task has not landed yet. */
export function notImplemented(route: string, task: string): Response {
  return Response.json(
    { ok: false, error: `${route} is not implemented yet.`, task },
    { status: 501 },
  );
}
