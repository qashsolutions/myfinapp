/**
 * Tester passes (owner decision, December 1, 2026; invariant 128): the admin invites up to 20
 * known people; each starts their pass once by ticking the server's tester agreement. Every
 * word of the agreement comes from the server and goes back unchanged.
 */

import type { components } from "@stackd/api-client";
import { useCallback, useEffect, useState } from "react";
import { type ApiFailure, api, failureOf } from "../../data/api.ts";

export type MyPass = components["schemas"]["PassOut"];
export type Passes = components["schemas"]["PassesOut"];

/** This account's pass: none, waiting to start, or running. null until the server answers. */
export function useMyPass(): { pass: MyPass | null; reload: () => Promise<void> } {
  const [pass, setPass] = useState<MyPass | null>(null);
  const reload = useCallback(async () => {
    const r = await api.GET("/api/billing/pass");
    if (!failureOf(r)) setPass(r.data as MyPass);
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { pass, reload };
}

/** Tick the agreement: the pass starts now. */
export async function claimPass(
  consent: NonNullable<MyPass["consent"]>,
): Promise<ApiFailure | null> {
  const r = await api.POST("/api/billing/pass/claim", {
    body: {
      consent: {
        version: consent.version,
        lines: consent.lines,
        agreement: consent.agreement,
        accepted: true,
      },
    },
  });
  return failureOf(r);
}

export async function fetchPasses(): Promise<Passes | ApiFailure> {
  const r = await api.GET("/api/billing/passes");
  return failureOf(r) ?? (r.data as Passes);
}

export async function addPass(email: string): Promise<Passes | ApiFailure> {
  const r = await api.POST("/api/billing/passes", { body: { email } });
  return failureOf(r) ?? (r.data as Passes);
}

export async function removePass(id: string): Promise<Passes | ApiFailure> {
  const r = await api.DELETE("/api/billing/passes/{pass_id}", {
    params: { path: { pass_id: id } },
  });
  return failureOf(r) ?? (r.data as Passes);
}
