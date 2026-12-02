/**
 * The last screen the person was on outside Me (invariant 129): Send feedback says where it
 * came from. The path only, kept for this tab, never a query or fragment.
 */
let last = "/";

export function noteScreen(pathname: string): void {
  if (!pathname.startsWith("/me")) last = pathname;
}

export function lastScreen(): string {
  return /^\/[A-Za-z0-9/_-]*$/.test(last) ? last.slice(0, 120) : "/";
}
