import "../auth/auth.css";

import { buttonClass, Card } from "@stackd/ui";
import { Link } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";

/** After deletion: public, nothing to load. */
export function DeletedScreen() {
  return (
    <main className="auth" id="main">
      <ScreenHeader title="Your account is deleted" actions={null} />
      <Card>
        <p>
          Your data is gone from this device. Every device is now signed out. We remove your account
          on our side soon.
        </p>
        <p className="auth__hint">Group members will see "Former member".</p>
        <p className="auth__hint">
          Changed your mind? Sign in with the same email. That starts a fresh account.
        </p>
      </Card>
      <Link to="/welcome" className={buttonClass({ block: true, variant: "secondary" })}>
        Back to the start
      </Link>
    </main>
  );
}
