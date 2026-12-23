"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { FormEvent } from "react";
import { Loader2, Pencil, Plus, Trash2 } from "lucide-react";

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

function toHexColor(value: string | null | undefined, fallback: string): string {
  return typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value.trim())
    ? value.trim()
    : fallback;
}

function notifyTaxonomyChanged(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("hub-taxonomy-changed"));
  }
}

export function RoomsManagerClient({ initialRooms, pages }: RoomsManagerClientProps) {
  const router = useRouter();
  const { session } = useHubSession();
  const { toast } = useToast();
  const canManage = Boolean(session?.authenticated && session?.canManageRooms);

  const [rooms, setRooms] = useState<Room[]>(() => sortRooms(initialRooms));
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<Room | null>(null);
  const [name, setName] = useState("");
  const [floor, setFloor] = useState("0");
  const [zoneType, setZoneType] = useState<ZoneType>("indoor");
  const [color, setColor] = useState("#3b82f6");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [deletingRoom, setDeletingRoom] = useState<Room | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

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
    setColor("#3b82f6");
    setDescription("");
    setError(null);
    setDialogOpen(true);
  }

  function openEdit(room: Room) {
    setEditingRoom(room);
    setName(room.name);
    setFloor(String(room.floor));
    setZoneType(room.zoneType === "outdoor" ? "outdoor" : "indoor");
    setColor(toHexColor(room.color, "#3b82f6"));
    setDescription(room.description);
    setError(null);
    setDialogOpen(true);
  }

  function openDelete(room: Room) {
    setDeletingRoom(room);
    setDeleteError(null);
  }

  async function handleDelete() {
    if (!deletingRoom || deleteBusy) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      const response = await fetch(
        `/api/spaces/${encodeURIComponent(deletingRoom.id)}`,
        {
          method: "DELETE",
          headers: { Accept: "application/json" },
        },
      );
      const data = (await response.json().catch(() => null)) as
        | { message?: string }
        | null;
      if (!response.ok) {
        setDeleteError(data?.message || "Could not delete the space.");
        return;
      }
      const removed = deletingRoom;
      setRooms((previous) => previous.filter((room) => room.id !== removed.id));
      setDeletingRoom(null);
      toast("Space deleted", {
        description: removed.name,
        variant: "success",
      });
      router.refresh();
      notifyTaxonomyChanged();
    } catch {
      setDeleteError("Could not reach the server.");
    } finally {
      setDeleteBusy(false);
    }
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
          color,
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
      notifyTaxonomyChanged();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl overflow-x-hidden">
      <header className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <h1 className="font-serif-display text-2xl leading-tight sm:text-3xl">
            Spaces
          </h1>
          <p className="mt-1 text-sm break-words text-muted-foreground">
            Rooms and outdoor zones across Valley of the Commons at Commons Hub, Austria.
          </p>
        </div>
        {canManage ? (
          <Button type="button" size="sm" onClick={openCreate} className="w-full sm:w-auto">
            <Plus />
            Add space
          </Button>
        ) : null}
      </header>

      <div className="mt-6 max-w-full min-w-0 overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        {rooms.length === 0 ? (
          <p className="p-6 text-center text-sm text-muted-foreground">
            No spaces have been added yet.
          </p>
        ) : (
          <div className="no-scrollbar w-full max-w-full overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="bg-sidebar text-left text-xs tracking-wide text-muted-foreground uppercase">
                <tr className="border-b border-border">
                  <th className="px-4 py-2.5 font-medium">Name</th>
                  <th className="px-4 py-2.5 font-medium">Floor</th>
                  <th className="px-4 py-2.5 font-medium">Type</th>
                  <th className="px-4 py-2.5 font-medium">Description</th>
                  <th className="px-4 py-2.5 font-medium">Wiki pages</th>
                  {canManage ? (
                    <th className="w-24 px-4 py-2.5">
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
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-10 min-w-10 px-2 sm:h-7 sm:min-w-0"
                          onClick={() => openEdit(room)}
                          aria-label={`Edit ${room.name}`}
                          title="Edit space"
                        >
                          <Pencil />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-10 min-w-10 px-2 hover:bg-destructive/10 hover:text-destructive sm:h-7 sm:min-w-0"
                          onClick={() => openDelete(room)}
                          aria-label={`Delete ${room.name}`}
                          title="Delete space"
                        >
                          <Trash2 />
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
        <DialogContent className="max-h-[85dvh] overflow-y-auto p-4 sm:p-6 [&>button.absolute]:top-2 [&>button.absolute]:right-2 [&>button.absolute]:inline-flex [&>button.absolute]:size-10 [&>button.absolute]:items-center [&>button.absolute]:justify-center [&>button.absolute]:rounded-full [&>button.absolute]:hover:bg-secondary">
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
                htmlFor="space-color"
                className="text-sm font-medium text-foreground"
              >
                Color
              </label>
              <div className="flex items-center gap-3">
                <input
                  id="space-color"
                  type="color"
                  value={color}
                  onChange={(event) => setColor(event.target.value)}
                  className="h-9 w-14 cursor-pointer rounded-md border border-border bg-background p-1"
                />
                <span className="font-mono text-xs text-muted-foreground">
                  {color}
                </span>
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

      <Dialog
        open={Boolean(deletingRoom)}
        onOpenChange={(open) => {
          if (!open && !deleteBusy) {
            setDeletingRoom(null);
            setDeleteError(null);
          }
        }}
      >
        <DialogContent className="max-h-[85dvh] overflow-y-auto p-4 sm:p-6 [&>button.absolute]:top-2 [&>button.absolute]:right-2 [&>button.absolute]:inline-flex [&>button.absolute]:size-10 [&>button.absolute]:items-center [&>button.absolute]:justify-center [&>button.absolute]:rounded-full [&>button.absolute]:hover:bg-secondary">
          <DialogHeader>
            <DialogTitle>Delete space</DialogTitle>
            <DialogDescription>
              {deletingRoom
                ? `Delete "${deletingRoom.name}"? Wiki pages in this space will be unlinked, and categories linked to it will lose their space. This cannot be undone.`
                : ""}
            </DialogDescription>
          </DialogHeader>

          {deleteError ? (
            <p className="text-sm text-destructive" role="alert">
              {deleteError}
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setDeletingRoom(null);
                setDeleteError(null);
              }}
              disabled={deleteBusy}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleDelete()}
              disabled={deleteBusy}
            >
              {deleteBusy ? <Loader2 className="animate-spin" /> : <Trash2 />}
              {deleteBusy ? "Deleting…" : "Delete space"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
