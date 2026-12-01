import { lazy, type ReactNode, Suspense } from "react";
import { Route, Routes } from "react-router";
import { LinkWithPhone } from "../features/auth/LinkWithPhone.tsx";
import { OtpEntry } from "../features/auth/OtpEntry.tsx";
import { SignIn } from "../features/auth/SignIn.tsx";
import { Welcome } from "../features/auth/Welcome.tsx";
import { InstallScreen } from "../features/pwa/InstallScreen.tsx";
import { PublicOnly } from "./RequireAuth.tsx";

const PasskeySetup = lazy(() =>
  import("../features/security/PasskeySetup.tsx").then((m) => ({ default: m.PasskeySetup })),
);
const DeletedScreen = lazy(() =>
  import("../features/settings/DeletedScreen.tsx").then((m) => ({ default: m.DeletedScreen })),
);
const KeptOnPhone = lazy(() =>
  import("../features/settings/KeptOnPhone.tsx").then((m) => ({ default: m.KeptOnPhone })),
);
const SignedInRoutes = lazy(() =>
  import("./SignedInRoutes.tsx").then((m) => ({ default: m.SignedInRoutes })),
);

/** A screen loaded on demand, with a plain word while it comes. */
function Later({ children }: { children: ReactNode }) {
  return <Suspense fallback={<p className="route-loading">Loading…</p>}>{children}</Suspense>;
}

export function AppRoutes() {
  return (
    <Routes>
      <Route element={<PublicOnly />}>
        <Route path="welcome" element={<Welcome />} />
        <Route path="signin" element={<SignIn />} />
        <Route path="signin/code" element={<OtpEntry />} />
        <Route path="signin/phone" element={<LinkWithPhone />} />
      </Route>
      <Route
        path="signup/passkey"
        element={
          <Later>
            <PasskeySetup />
          </Later>
        }
      />
      {/* No guard: shown right after deletion, when the session is already gone. */}
      <Route
        path="deleted"
        element={
          <Later>
            <DeletedScreen />
          </Later>
        }
      />
      {/* A plan that ended: the account closed, the data kept on this device (October 20, 2026). */}
      <Route
        path="kept"
        element={
          <Later>
            <KeptOnPhone />
          </Later>
        }
      />
      {/* The website's "Install the app" lands here; no sign-in needed (October 19, 2026). */}
      <Route path="install" element={<InstallScreen />} />
      {/* Everything else loads on demand, after the public pages (December 1, 2026). */}
      <Route
        path="*"
        element={
          <Suspense fallback={<p className="route-loading">Loading…</p>}>
            <SignedInRoutes />
          </Suspense>
        }
      />
    </Routes>
  );
}
