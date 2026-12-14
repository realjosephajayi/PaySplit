// Liveness check for uptime monitors and the deploy smoke test.
export function GET() {
  return Response.json(
    { status: "ok", service: "paysplit-web", time: new Date().toISOString() },
    { headers: { "Cache-Control": "no-store" } },
  );
}
