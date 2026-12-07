import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import {
  addMechanic,
  archiveMechanic,
  listMechanics,
  restoreMechanic,
} from "@/lib/mechanics.functions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Functional roster controls. Visual treatment stays with the Settings pass. */
export function MechanicsSettings({ canArchive }: { canArchive: boolean }) {
  const queryClient = useQueryClient();
  const load = useServerFn(listMechanics);
  const add = useServerFn(addMechanic);
  const archive = useServerFn(archiveMechanic);
  const restore = useServerFn(restoreMechanic);
  const roster = useQuery({ queryKey: ["mechanics-roster"], queryFn: () => load() });
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function run(key: string, action: () => Promise<unknown>) {
    setBusy(key);
    setProblem(null);
    try {
      await action();
      await queryClient.invalidateQueries({ queryKey: ["mechanics-roster"] });
      await queryClient.invalidateQueries({ queryKey: ["dashboard"] });
    } catch (err) {
      setProblem(err instanceof Error ? err.message : "That mechanic change did not save.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="font-display text-base">Mechanics</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Archived mechanics leave the dashboard and number entry. Their monthly and yearly history
          stays.
        </p>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const next = name.trim();
            if (!next || busy) return;
            void run("add", async () => {
              await add({ data: { name: next } });
              setName("");
            });
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="mechanic-name">Name</Label>
            <Input
              id="mechanic-name"
              value={name}
              maxLength={80}
              disabled={busy !== null}
              onChange={(event) => setName(event.target.value)}
            />
          </div>
          <Button type="submit" disabled={busy !== null || name.trim() === ""}>
            {busy === "add" ? "Adding…" : "Add mechanic"}
          </Button>
        </form>
        {roster.isLoading && <p className="text-sm text-muted-foreground">Loading mechanics…</p>}
        {roster.error && (
          <p role="alert" className="text-sm text-destructive">
            {roster.error instanceof Error
              ? roster.error.message
              : "Mechanics could not be loaded."}
          </p>
        )}
        <ul className="space-y-2">
          {(roster.data ?? []).map((mechanic) => (
            <li
              key={mechanic.id ?? mechanic.name}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3"
            >
              <span className="font-medium">
                {mechanic.name}{" "}
                {mechanic.archived_at && <Badge variant="secondary">Archived</Badge>}
              </span>
              {canArchive &&
                (mechanic.archived_at ? (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() =>
                      void run(mechanic.name, () => restore({ data: { name: mechanic.name } }))
                    }
                  >
                    {busy === mechanic.name ? "Saving…" : "Restore"}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy !== null}
                    onClick={() =>
                      void run(mechanic.name, () => archive({ data: { name: mechanic.name } }))
                    }
                  >
                    {busy === mechanic.name ? "Saving…" : "Archive"}
                  </Button>
                ))}
            </li>
          ))}
        </ul>
        {problem && (
          <p role="alert" className="text-sm text-destructive">
            {problem}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
