"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Loader2, Pencil, Plus } from "lucide-react";

import type { Room, WikiPage } from "@/lib/db";

import { useToast } from "./Toast";
import { Badge } from "./ui/badge";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { Textarea } from "./ui/textarea";
import { useHubSession } from "./useHubSession";

interface RoomsManagerClientProps {
  initialRooms: Room[];
  pages: WikiPage[];
}

type ZoneType = "indoor" | "outdoor";

function sortRooms(rooms: Room[]): Room[] {
  return [...rooms].sort(
    (a, b) => a.floor - b.floor || a.name.localeCompare(b.name),
  );
}

export function RoomsManagerClient({ initialRooms, pages }: RoomsManagerClientProps) {
  const router = useRouter();
  const { session } = useHubSession();
  const { toast } = useToast();
  const canManage = Boolean(session?.canManageRooms);

  const [rooms, setRooms] = useState<Room[]>(() => sortRooms(initialRooms));
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [name, setName] = useState("");
  const [floor, setFloor] = useState("0");
  const [zoneType, setZoneType] = useState<ZoneType>("indoor");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const page of pages) {
      if (!page.roomId) continue;
      counts.set(page.roomId, (counts.get(page.roomId) ?? 0) + 1);
    }
    return counts;
  }, [pages]);

  function openCreate() {
    setEditingRoom(null);
    setName("");
    setFloor("0");
    setZoneType("indoor");
    setDescription("");
    setError(null);
    setDialogOpen(true);
  }

  function openEdit(room: Room) {
    setEditingRoom(room);
    setName(room.name);
    setFloor(String(room.floor));
    setZoneType(room.zoneType === "outdoor" ? "outdoor" : "indoor");
    setDescription(room.description);
    setError(null);
    setDialogOpen(true);
  }

  function handleDialogChange(open: boolean) {
    setDialogOpen(open);
    if (!open) setError(null);
  }

  async function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Space name is required.");
      return;
    }
    const parsedFloor = Number(floor);
    const floorValue = Number.isFinite(parsedFloor) ? parsedFloor : 0;

    setSaving(true);
    const url = editingRoom
      ? `/api/rooms/${encodeURIComponent(editingRoom.id)}`
      : "/api/rooms";
    const method = editingRoom ? "PATCH" : "POST";

    try {
      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          floor: floorValue,
          zoneType,
          description: description.trim(),
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | { room?: Room; message?: string }
        | null;
      if (!response.ok || !data?.room) {
        setError(data?.message || "Could not save the space.");
        return;
      }
      const saved = data.room;
      setRooms((previous) =>
        sortRooms(
          editingRoom
            ? previous.map((room) => (room.id === saved.id ? saved : room))
            : [...previous, saved],
        ),
      );
      setDialogOpen(false);
      toast(editingRoom ? "Space updated" : "Space added", {
        description: saved.name,
        variant: "success",
      });
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div>
          <h1 className="font-serif-display text-3xl">
            Spaces
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Rooms and outdoor zones across Valley of the Commons at Commons Hub, Austria.
          </p>
        </div>
        {canManage ? (
          <Button type="button" size="sm" onClick={openCreate}>
            <Plus />
            Add space
          </Button>
        ) : null}
      </header>

      <div className="mt-6 overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        {rooms.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            No spaces have been added yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-sidebar text-left text-xs tracking-wide text-muted-foreground uppercase">
                <tr className="border-b border-border">
                  <th className="px-4 py-2.5 font-medium">Name</th>
                  <th className="px-4 py-2.5 font-medium">Floor</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">Description</th>
                  <th className="px-4 py-2.5 font-medium">Wiki pages</th>
                  {canManage ? (
                    <th className="w-10 px-4 py-2.5">
                      <span className="sr-only">Actions</span>
                    </th>
                  ) : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rooms.map((room) => (
                  <tr
                    key={room.id}
                    className="align-top transition-colors duration-150 hover:bg-muted/50"
                  >
                    <td className="px-4 py-3 font-medium whitespace-nowrap text-foreground">
                      {room.name}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                      {room.floor}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <Badge variant="outline" className="capitalize">
                        {room.zoneType === "outdoor" ? "Outdoor" : "Indoor"}
                      </Badge>
                    </td>
                    <td className="min-w-[200px] px-4 py-3 text-muted-foreground">
                      {room.description || "—"}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                      {pageCounts.get(room.id) ?? 0}
                    </td>
                    {canManage ? (
                      <td className="px-4 py-3 text-right">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2"
                          onClick={() => openEdit(room)}
                          aria-label={`Edit ${room.name}`}
                        >
                          <Pencil />
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Dialog open={dialogOpen} onOpenChange={handleDialogChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editingRoom ? "Edit space" : "Add space"}</DialogTitle>
            <DialogDescription>
              {editingRoom
                ? "Update this space's name, floor, type, and description."
                : "Add a room or outdoor zone to the hub directory."}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(event) => void handleSave(event)} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="space-name"
                className="text-sm font-medium text-foreground"
              >
                Name
              </label>
              <Input
                id="space-name"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="e.g. Hardware Lab"
                required
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="space-floor"
                  className="text-sm font-medium text-foreground"
                >
                  Floor
                </label>
                <Input
                  id="space-floor"
                  type="number"
                  step={1}
                  value={floor}
                  onChange={(event) => setFloor(event.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="space-type"
                  className="text-sm font-medium text-foreground"
                >
                  Type
                </label>
                <Select
                  value={zoneType}
                  onValueChange={(value) =>
                    setZoneType(value === "outdoor" ? "outdoor" : "indoor")
                  }
                >
                  <SelectTrigger id="space-type" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="indoor">Indoor</SelectItem>
                    <SelectItem value="outdoor">Outdoor</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="space-description"
                className="text-sm font-medium text-foreground"
              >
                Description
              </label>
              <Textarea
                id="space-description"
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="What is in this space and what is it used for?"
                rows={3}
              />
            </div>

            {error ? (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
                disabled={saving}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="animate-spin" /> : null}
                {saving
                  ? "Saving…"
                  : editingRoom
                    ? "Save changes"
                    : "Add space"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
