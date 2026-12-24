import { NextResponse, type NextRequest } from "next/server";

const PUBLIC_PATHS = new Set([
  "/login",
  "/robots.txt",
  "/manifest.webmanifest",
  "/sw.js",
  "/favicon.ico",
]);

const STATIC_EXT_RE = /\.(?:ico|png|jpg|jpeg|svg|webp|gif|css|js|map|woff2?|ttf|txt|xml)$/i;

function hasSessionCookie(req: NextRequest): boolean {
  return Boolean(
    req.cookies.get("better-auth.session_token")?.value ||
      req.cookies.get("__Secure-better-auth.session_token")?.value,
  );
}

export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;

  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/api/") ||
    pathname.startsWith("/icons/") ||
    PUBLIC_PATHS.has(pathname) ||
    STATIC_EXT_RE.test(pathname)
  ) {
    return NextResponse.next();
  }

  if (!hasSessionCookie(req)) {
    const loginUrl = req.nextUrl.clone();
    loginUrl.pathname = "/login";
    const returnTarget = `${pathname}${search}`;
    loginUrl.search = returnTarget && returnTarget !== "/" ? `?returnTo=${encodeURIComponent(returnTarget)}` : "";
    const res = NextResponse.redirect(loginUrl, 307);
    res.headers.set("Cache-Control", "private, no-store, max-age=0");
    return res;
  }

  const res = NextResponse.next();
  res.headers.set("Cache-Control", "private, no-store, max-age=0");
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
