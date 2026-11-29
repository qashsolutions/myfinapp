import "./security.css";

import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { biometricName } from "../../lib/platform.ts";
import { ActiveDevices } from "./ActiveDevices.tsx";
import { AutoLockSetting } from "./AutoLockSetting.tsx";
import { BackupSettings } from "./BackupSettings.tsx";
import { ManagePasskeys } from "./ManagePasskeys.tsx";
import { RecentActivity } from "./RecentActivity.tsx";
import { PendingRecovery } from "./RecoveryCards.tsx";

/** Me → Sign-in & security ("Security & backup" in mockup F6Security; renamed to match Me and the emails, November 25, 2026). */
export function SecurityScreen() {
  return (
    <>
      <ScreenHeader title="Sign-in & security" actions={null} back="/me" />
      <PendingRecovery />
      <BackupSettings />
      <ManagePasskeys />
      <AutoLockSetting />
      <ActiveDevices />
      <RecentActivity />
      <p className="auth__fineprint">
        Removing a passkey needs a quick {biometricName()} check. So does signing out a device.
        Changing the auto-lock does too.
      </p>
    </>
  );
}
