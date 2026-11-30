export function proxy(_request: Request) {
  // Guest authorization now lives in the application routes. Returning no
  // response preserves the original route instead of the temporary 503 gate.
}
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
