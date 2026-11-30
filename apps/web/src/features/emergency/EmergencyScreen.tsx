import { Word } from "../../app/layout/Word.tsx";
import "../goals/goals.css";

import { Button, Card } from "@stackd/ui";
import { useNavigate } from "react-router";
import { ScreenHeader } from "../../app/layout/ScreenHeader.tsx";
import { useDb } from "../../data/DbProvider.tsx";
import { formatCents, todayIso } from "../../lib/format.ts";
import { createGoal, useGoalProgress, useGoals } from "../goals/useGoals.ts";
import { isEmergencyJar } from "../home/useHome.ts";
import { EmergencySection } from "./EmergencySection.tsx";

/**
 * The standalone emergency-fund screen (fast-follow 1; mockup F5Emergency): the same runway,
 * target, milestones and plan as inside the jar, reachable from Home's card without opening
 * the jar first. The money still lives in the "Emergency fund" jar.
 */
export function EmergencyScreen() {
  const { db } = useDb();
  const navigate = useNavigate();
  const today = todayIso();
  const goals = useGoals();
  const jar = goals?.find((g) => isEmergencyJar(g) && g.status !== "archived") ?? null;
  const view = useGoalProgress(jar, today);
  const saved = view?.progress?.current ?? 0;

  async function createJar() {
    const goal = await createGoal(db, {
      kind: "save",
      title: "Emergency fund",
      target_cents: 100000, // the $1,000 starter fund; raise it to a month of essentials later
      target_days: null,
      label: null,
      category_id: null,
      start_date: today,
      end_date: null,
      baseline_cents: null,
      group_id: null,
    });
    navigate(`/goals/${goal.id}`);
  }

  return (
    <>
      <ScreenHeader title="Emergency fund" actions={null} back="/" />
      {goals && !jar ? (
        <Card as="section" aria-label="Start the fund">
          <Word>Start</Word>
          <p>Start with $1,000. Then build to 3 months.</p>
          <Button block onClick={createJar}>
            Start the fund
          </Button>
        </Card>
      ) : null}
      {jar ? (
        <>
          <EmergencySection savedCents={saved} />
          <Card as="section" aria-label="The jar">
            <p>
              {formatCents(saved)}
              {jar.target_cents ? ` of ${formatCents(jar.target_cents)}` : ""} set aside.
            </p>
            <Button block variant="secondary" onClick={() => navigate(`/goals/${jar.id}`)}>
              Log money
            </Button>
          </Card>
        </>
      ) : null}
      <p className="auth__fineprint">Math on your own numbers.</p>
    </>
  );
}
