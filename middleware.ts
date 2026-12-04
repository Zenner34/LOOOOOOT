import { NextResponse, type NextRequest } from "next/server";
import { isAdminFromHeader } from "./lib/auth";

// Pages anyone can open: the homepage (the assignment sheet), the
// per-night sheets under /assignments, and the login page. Every other
// page is admin-only; non-admins are sent to the homepage.
function isPublicPage(pathname: string): boolean {
  return (
    pathname === "/" ||
    pathname === "/login" ||
    pathname === "/assignments" ||
    pathname.startsWith("/assignments/")
  );
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const method = req.method.toUpperCase();
  const cookie = req.headers.get("cookie");

  if (pathname.startsWith("/api/")) {
    // Gate all non-GET /api/* routes (except login/logout) behind admin cookie.
    const isLogin = pathname.startsWith("/api/login") || pathname.startsWith("/api/logout");
    const isMutation = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
    if (isMutation && !isLogin && !(await isAdminFromHeader(cookie))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.next();
  }

  if (!isPublicPage(pathname) && !(await isAdminFromHeader(cookie))) {
    const url = req.nextUrl.clone();
    url.pathname = "/";
    url.search = "";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // Everything except Next internals and static files (anything with an
  // extension, e.g. /logo.png, /bosses/*.png, /favicon.ico).
  matcher: ["/((?!_next/static|_next/image|.*\\.[^/]+$).*)"],
};
