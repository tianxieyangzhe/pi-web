"use client";

import { LoginGate } from "../../web/auth/login-gate";
import { Workspace } from "../../web/workspace/workspace";

export default function Page() {
  return <LoginGate><Workspace /></LoginGate>;
}
