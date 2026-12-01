import { render, screen, within } from "@testing-library/react";
import type { Category } from "../../src/data/db.ts";
import { CategoryBreakdown } from "../../src/features/money/CategoryBreakdown.tsx";

/** Where it went, visual (December 1, 2026): total, one split bar, icon rows with shares. */
const cat = (id: string, name: string): [string, Category] => [
  id,
  { id, name, kind: "expense", bucket: "want", is_default: true, sort: 1 },
];

it("shows the total spent, a bar split by category, and each row's share", () => {
  render(
    <CategoryBreakdown
      totals={{
        by_category: [
          { category_id: "cat-rent", out_cents: 150000 },
          { category_id: "cat-groceries", out_cents: 50000 },
          { category_id: null, out_cents: 50000 },
          { category_id: "cat-refunded", out_cents: -1000 },
        ],
      }}
      categories={new Map([cat("cat-rent", "Mortgage"), cat("cat-groceries", "Groceries")])}
    />,
  );
  const card = screen.getByRole("region", { name: "By category" });
  expect(within(card).getByText("$2,500.00")).toBeInTheDocument();
  expect(within(card).getByRole("img", { name: /^Spent \$2,500\.00: / })).toHaveAccessibleName(
    "Spent $2,500.00: Mortgage 60%, Groceries 20%, Uncategorized 20%",
  );
  expect(card).toHaveTextContent("Mortgage$1,500.0060%");
  // A category that netted below zero (all refunds) is not a slice of spending.
  expect(card).not.toHaveTextContent("Unknown");
});
