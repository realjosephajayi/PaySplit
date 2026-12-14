import { NextResponse, type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

/** Pages that need a signed-in user. Pages re-check on the server; this only saves a round trip. */
const PROTECTED = ["/dashboard", "/onboarding", "/destinations", "/rules", "/splits", "/admin"];
/** Open pages inside a protected prefix. */
const PUBLIC = ["/admin/sign-in"];
/** Pages a signed-in user has no reason to see. */
const SIGNED_OUT_ONLY = ["/sign-in", "/sign-up"];

const matches = (path: string, prefixes: string[]) => prefixes.some((p) => path === p || path.startsWith(`${p}/`));

/** A redirect that keeps any refreshed session cookies and no-cache headers. */
function redirectKeepingSession(from: NextResponse, url: URL) {
  const redirect = NextResponse.redirect(url);
  for (const cookie of from.cookies.getAll()) redirect.cookies.set(cookie);
  for (const name of ["cache-control", "expires", "pragma"]) {
    const value = from.headers.get(name);
    if (value) redirect.headers.set(name, value);
  }
  return redirect;
}

export async function proxy(request: NextRequest) {
  let session: Awaited<ReturnType<typeof updateSession>>;
  try {
    session = await updateSession(request);
  } catch (error) {
    // Missing configuration or Supabase unreachable: let the page render its own error state.
    console.error("[proxy] session refresh failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.next({ request });
  }
  const { response, userId } = session;
  const path = request.nextUrl.pathname;

  if (!userId && matches(path, PROTECTED) && !matches(path, PUBLIC)) {
    const url = new URL(path.startsWith("/admin") ? "/admin/sign-in" : "/sign-in", request.url);
    url.searchParams.set("next", path + request.nextUrl.search);
    return redirectKeepingSession(response, url);
  }
  if (userId && matches(path, SIGNED_OUT_ONLY)) {
    return redirectKeepingSession(response, new URL("/dashboard", request.url));
  }
  return response;
}

export const config = {
  // Everything except static files, images, the health check, and the
  // provider webhooks and cron sweep (signed or secret-checked, no session).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/health|api/v1/webhooks|api/v1/cron|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
