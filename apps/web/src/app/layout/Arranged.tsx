import { Button } from "@stackd/ui";
import { type ReactNode, useState } from "react";
import { CustomizeCards } from "./CustomizeCards.tsx";
import { type CardSpec, isShort, shownCards, useCardLayout } from "./cardLayout.ts";
import { ShortCard } from "./ShortCard.tsx";

/**
 * A screen's cards in the person's order, with "Customize" under them (owner decision, October
 * 25, 2026: every screen can be arranged). `render` draws one card by id, or null when it has
 * nothing to show right now; switched-off cards are never drawn.
 */
export function Arranged<Id extends string>({
  screen,
  name,
  cards,
  render,
  force,
  defaultFull,
  neverShort,
}: {
  /** Settings key prefix: `<screen>.layout`. */
  screen: string;
  /** What the person calls the screen, as in "Customize Insights". */
  name: string;
  cards: readonly CardSpec<Id>[];
  render: (id: Id) => ReactNode;
  /** Cards drawn this visit even when switched off (see `shownCards`). */
  force?: readonly Id[];
  /**
   * Short cards like Home's (December 10, 2026): given, every other card starts short, one tap
   * opens it in place, and Customize offers Short / Full. Left out, every card stays full.
   */
  defaultFull?: readonly Id[];
  neverShort?: readonly Id[];
}) {
  const layout = useCardLayout(screen, cards, defaultFull ? [...defaultFull] : undefined);
  const info = new Map(cards.map(([id, title, line]) => [id, { title, line }]));
  const [open, setOpen] = useState(false);
  return (
    <>
      {shownCards(layout, force).map((id) =>
        defaultFull ? (
          <ShortCard
            key={id}
            openKey={`${screen}:${id}`}
            title={info.get(id)?.title ?? id}
            line={info.get(id)?.line ?? ""}
            short={isShort(layout, id) && !neverShort?.includes(id)}
          >
            {render(id)}
          </ShortCard>
        ) : (
          <Slot key={id}>{render(id)}</Slot>
        ),
      )}
      {layout.ready ? (
        <Button
          variant="ghost"
          size="sm"
          className="arranged__customize"
          onClick={() => setOpen(true)}
        >
          Customize {name}
        </Button>
      ) : null}
      <CustomizeCards
        screen={screen}
        title={`Customize ${name}`}
        listLabel={`${name} cards, in order`}
        cards={cards}
        open={open}
        onClose={() => setOpen(false)}
        layout={layout}
        defaultFull={defaultFull}
        neverShort={neverShort}
      />
    </>
  );
}

function Slot({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
