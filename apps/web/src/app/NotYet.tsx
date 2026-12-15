import { Card } from "@stackd/ui";
import { Link } from "react-router";
import { ScreenHeader } from "./layout/ScreenHeader.tsx";

export function NotFound() {
  return (
    <>
      <ScreenHeader title="That page isn't here" actions={null} />
      <Card>
        <p>
          <Link to="/">Back to Home</Link>
        </p>
      </Card>
    </>
  );
}
