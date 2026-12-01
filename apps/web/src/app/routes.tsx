import { lazy, type ReactNode, Suspense } from "react";
import { Route, Routes } from "react-router";
import { LinkWithPhone } from "../features/auth/LinkWithPhone.tsx";
import { OtpEntry } from "../features/auth/OtpEntry.tsx";
import { SignIn } from "../features/auth/SignIn.tsx";
import { Welcome } from "../features/auth/Welcome.tsx";
import { InstallScreen } from "../features/pwa/InstallScreen.tsx";
import { PublicOnly } from "./RequireAuth.tsx";

const PasskeySetup = loadOnDemand(
  () => import("../features/security/PasskeySetup.tsx"),
  (m) => m.PasskeySetup,
);
const DeletedScreen = loadOnDemand(
  () => import("../features/settings/DeletedScreen.tsx"),
  (m) => m.DeletedScreen,
);
const KeptOnPhone = loadOnDemand(
  () => import("../features/settings/KeptOnPhone.tsx"),
  (m) => m.KeptOnPhone,
);
/**
 * A bundle loaded on demand: tried twice a second apart, then a plain "can't load" with Retry
 * instead of the crash screen (a first visit that loses its connection mid-load; an installed
 * app has every bundle cached).
 */
function loadOnDemand<T>(load: () => Promise<T>, pick: (m: T) => () => ReactNode) {
  return lazy(() =>
    load()
      .catch(() => new Promise((r) => setTimeout(r, 1000)).then(load))
      .then((m) => ({ default: pick(m) }))
      .catch(() => ({ default: LoadFailed })),
  );
}

function LoadFailed() {
  return (
    <main className="route-loading" role="alert">
      <p>
        <strong>Can't load.</strong> Check your connection.
      </p>
      <button type="button" className="auth__link" onClick={() => window.location.reload()}>
        Retry
      </button>
    </main>
  );
}

const SignedInRoutes = loadOnDemand(
  () => import("./SignedInRoutes.tsx"),
  (m) => m.SignedInRoutes,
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
