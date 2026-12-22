"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";

import type { Room } from "@/lib/db";
import type { UploadResponse } from "@/lib/hub-constants";

import { DemoRoleButtons } from "./DemoRoleButtons";
import { useHubSession } from "./useHubSession";

interface RoomsManagerClientProps {
  initialRooms: Room[];
}

interface HealthResponse {
  ok: boolean;
  status: string;
  qdrant: {
    ok: boolean;
    url: string;
    collections: string[] | null;
    points: number | null;
    error?: string;
  };
}

interface RoomFormState {
  id: string;
  name: string;
  floor: string;
  zoneType: string;
  description: string;
  x: string;
  y: string;
  z: string;
  width: string;
  depth: string;
  color: string;
}

const EMPTY_ROOM_FORM: RoomFormState = {
  id: "",
  name: "",
  floor: "0",
  zoneType: "indoor",
  description: "",
  x: "0",
  y: "0",
  z: "0",
  width: "4",
  depth: "4",
  color: "#3b82f6",
};

function parseNumberOr(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function formatNumber(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

function roomToForm(room: Room): RoomFormState {
  return {
    id: room.id,
    name: room.name,
    floor: String(room.floor),
    zoneType: room.zoneType,
    description: room.description,
    x: String(room.x),
    y: String(room.y),
    z: String(room.z),
    width: String(room.width),
    depth: String(room.depth),
    color: room.color,
  };
}

export function RoomsManagerClient({ initialRooms }: RoomsManagerClientProps) {
  const { session, loading } = useHubSession();
  const [rooms, setRooms] = useState<Room[]>(initialRooms);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthChecked, setHealthChecked] = useState(false);

  const [newRoom, setNewRoom] = useState<RoomFormState>(EMPTY_ROOM_FORM);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [createOk, setCreateOk] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<RoomFormState>(EMPTY_ROOM_FORM);
  const [savingEdit, setSavingEdit] = useState(false);
  const [scanBusyId, setScanBusyId] = useState<string | null>(null);
  const [roomActionError, setRoomActionError] = useState<string | null>(null);
  const [roomActionOk, setRoomActionOk] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/health", { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((data: HealthResponse | null) => {
        if (cancelled) return;
        setHealth(data);
        setHealthChecked(true);
      })
      .catch(() => {
        if (cancelled) return;
        setHealth(null);
        setHealthChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const canManage = Boolean(session?.canManageRooms);
  const anchorsReady = Boolean(
    health?.qdrant.ok && health.qdrant.collections?.includes("hub_anchors"),
  );

  async function handleCreateRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    if (!newRoom.name.trim()) {
      setCreateError("Room name is required.");
      return;
    }
    setCreating(true);
    setCreateError(null);
    setCreateOk(null);
    try {
      const payload = {
        ...(newRoom.id.trim() ? { id: newRoom.id.trim() } : {}),
        name: newRoom.name.trim(),
        floor: parseNumberOr(newRoom.floor, 0),
        zoneType: newRoom.zoneType,
        description: newRoom.description.trim(),
        x: parseNumberOr(newRoom.x, 0),
        y: parseNumberOr(newRoom.y, 0),
        z: parseNumberOr(newRoom.z, 0),
        width: parseNumberOr(newRoom.width, 4),
        depth: parseNumberOr(newRoom.depth, 4),
        color: newRoom.color,
      };
      const response = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => null)) as
        | { room?: Room; message?: string }
        | null;
      if (!response.ok || !data?.room) {
        throw new Error(data?.message || `Could not create room (${response.status}).`);
      }
      const created = data.room;
      setRooms((previous) =>
        [...previous, created].sort((a, b) => a.floor - b.floor || a.name.localeCompare(b.name)),
      );
      setNewRoom(EMPTY_ROOM_FORM);
      setCreateOk(`Room "${created.name}" added to the hub map.`);
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : "Could not create room.");
    } finally {
      setCreating(false);
    }
  }

  function startEditing(room: Room) {
    setEditingId(room.id);
    setEditForm(roomToForm(room));
    setRoomActionError(null);
    setRoomActionOk(null);
  }

  async function handleSaveRoom(event: FormEvent<HTMLFormElement>, room: Room) {
    event.preventDefault();
    if (savingEdit) return;
    if (!editForm.name.trim()) {
      setRoomActionError("Room name cannot be empty.");
      return;
    }
    setSavingEdit(true);
    setRoomActionError(null);
    setRoomActionOk(null);
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(room.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          name: editForm.name.trim(),
          floor: parseNumberOr(editForm.floor, 0),
          zoneType: editForm.zoneType,
          description: editForm.description.trim(),
          x: parseNumberOr(editForm.x, 0),
          y: parseNumberOr(editForm.y, 0),
          z: parseNumberOr(editForm.z, 0),
          width: parseNumberOr(editForm.width, 4),
          depth: parseNumberOr(editForm.depth, 4),
          color: editForm.color,
        }),
      });
      const data = (await response.json().catch(() => null)) as
        | { room?: Room; message?: string }
        | null;
      if (!response.ok || !data?.room) {
        throw new Error(data?.message || `Could not update room (${response.status}).`);
      }
      const updated = data.room;
      setRooms((previous) =>
        previous
          .map((item) => (item.id === updated.id ? updated : item))
          .sort((a, b) => a.floor - b.floor || a.name.localeCompare(b.name)),
      );
      setEditingId(null);
      setRoomActionOk(`Room "${updated.name}" updated.`);
    } catch (error) {
      setRoomActionError(error instanceof Error ? error.message : "Could not update room.");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleScanUpload(room: Room, file: File | undefined) {
    if (!file) return;
    if (!/\.glb$/i.test(file.name) && file.type !== "model/gltf-binary") {
      setRoomActionError("3D scans must be binary glTF (.glb) files.");
      setRoomActionOk(null);
      return;
    }
    setScanBusyId(room.id);
    setRoomActionError(null);
    setRoomActionOk(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const uploadResponse = await fetch("/api/uploads", { method: "POST", body: form });
      const uploadData = (await uploadResponse.json().catch(() => null)) as
        | (UploadResponse & { message?: string })
        | null;
      if (!uploadResponse.ok || !uploadData?.url) {
        throw new Error(uploadData?.message || `Upload failed (${uploadResponse.status}).`);
      }
      const patchResponse = await fetch(`/api/rooms/${encodeURIComponent(room.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ scanGlbUrl: uploadData.url }),
      });
      const patchData = (await patchResponse.json().catch(() => null)) as
        | { room?: Room; message?: string }
        | null;
      if (!patchResponse.ok || !patchData?.room) {
        throw new Error(patchData?.message || `Could not link scan (${patchResponse.status}).`);
      }
      const updated = patchData.room;
      setRooms((previous) =>
        previous.map((item) => (item.id === updated.id ? updated : item)),
      );
      setRoomActionOk(
        `3D scan linked to ${updated.name}. Toggle “3D Scan” on the Explore Hub map to view it.`,
      );
    } catch (error) {
      setRoomActionError(error instanceof Error ? error.message : "Could not upload the 3D scan.");
    } finally {
      setScanBusyId(null);
    }
  }

  async function handleRemoveScan(room: Room) {
    setScanBusyId(room.id);
    setRoomActionError(null);
    setRoomActionOk(null);
    try {
      const response = await fetch(`/api/rooms/${encodeURIComponent(room.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ scanGlbUrl: null }),
      });
      const data = (await response.json().catch(() => null)) as
        | { room?: Room; message?: string }
        | null;
      if (!response.ok || !data?.room) {
        throw new Error(data?.message || `Could not remove scan (${response.status}).`);
      }
      const updated = data.room;
      setRooms((previous) =>
        previous.map((item) => (item.id === updated.id ? updated : item)),
      );
      setRoomActionOk(`3D scan removed from ${updated.name}.`);
    } catch (error) {
      setRoomActionError(error instanceof Error ? error.message : "Could not remove the scan.");
    } finally {
      setScanBusyId(null);
    }
  }

  return (
    <div className="rooms-manager">
      <div
        className={`qdrant-indicator ${
          !healthChecked ? "is-pending" : anchorsReady ? "is-ok" : health?.qdrant.ok ? "is-warn" : "is-off"
        }`}
      >
        <span className="qdrant-pulse" aria-hidden="true" />
        <div>
          <strong>Qdrant `hub_anchors` collection</strong>
          <p>
            {!healthChecked
              ? "Checking Qdrant collections…"
              : anchorsReady
                ? `Ready for future 3D scan keyframes${health?.qdrant.points !== null && health?.qdrant.points !== undefined ? ` · ${health.qdrant.points} wiki vectors indexed` : ""}.`
                : health?.qdrant.ok
                  ? "Qdrant reachable — hub_anchors will initialize on the next collection sync, ready for future 3D scan keyframes."
                  : `Qdrant offline${health?.qdrant.error ? ` (${health.qdrant.error})` : ""} — the hub_anchors collection will initialize when Qdrant is reachable, ready for future 3D scan keyframes.`}
          </p>
          {health?.qdrant.url ? <code>{health.qdrant.url}</code> : null}
        </div>
        <span
          className={`badge ${
            !healthChecked ? "badge-muted" : anchorsReady ? "badge-ok" : "badge-warn"
          }`}
        >
          {!healthChecked ? "checking" : anchorsReady ? "ready" : health?.qdrant.ok ? "pending" : "offline"}
        </span>
      </div>

      {loading && !session ? (
        <div className="panel loading-card">
          <span className="spinner" aria-hidden="true" />
          Checking your Belfry session…
        </div>
      ) : !canManage ? (
        <section className="rooms-gate panel">
          <h2>{session?.authenticated ? "Host or admin access required" : "Sign in to manage rooms"}</h2>
          <p>
            {session?.authenticated
              ? `You are signed in as a ${session.role}. Adding rooms, editing coordinates, and uploading .glb 3D scans requires a host or admin role.`
              : "Adding rooms, editing coordinates, and uploading .glb 3D scans requires a Belfry host or admin role."}
          </p>
          <div className="access-actions">
            <a href="/api/auth/login" className="btn btn-primary">
              Sign in with Belfry
            </a>
            {session?.demoEnabled ? (
              <div className="access-demo">
                <span className="meta-label">Local demo role</span>
                <DemoRoleButtons roles={["host", "admin"]} />
              </div>
            ) : null}
          </div>
        </section>
      ) : (
        <section className="panel add-room-panel">
          <div className="section-head compact">
            <div>
              <p className="eyebrow">
                <span className="eyebrow-dot" aria-hidden="true" />
                Host tools
              </p>
              <h2>Add a hub room</h2>
            </div>
          </div>
          {createError ? (
            <div className="banner banner-error" role="alert">
              <strong>Could not add room</strong>
              <span>{createError}</span>
            </div>
          ) : null}
          {createOk ? (
            <div className="banner banner-ok" role="status">
              <strong>Room added</strong>
              <span>{createOk}</span>
            </div>
          ) : null}
          <form className="editor-form" onSubmit={handleCreateRoom}>
            <div className="field-grid-3">
              <label className="field">
                <span className="field-label">Room name *</span>
                <input
                  className="field-input"
                  value={newRoom.name}
                  onChange={(event) => setNewRoom((prev) => ({ ...prev, name: event.target.value }))}
                  placeholder="e.g. Laser Lab"
                  required
                />
              </label>
              <label className="field">
                <span className="field-label">Room id (optional)</span>
                <input
                  className="field-input"
                  value={newRoom.id}
                  onChange={(event) => setNewRoom((prev) => ({ ...prev, id: event.target.value }))}
                  placeholder="laser-lab"
                />
              </label>
              <label className="field">
                <span className="field-label">Zone type</span>
                <select
                  className="field-select"
                  value={newRoom.zoneType}
                  onChange={(event) =>
                    setNewRoom((prev) => ({ ...prev, zoneType: event.target.value }))
                  }
                >
                  <option value="indoor">Indoor</option>
                  <option value="outdoor">Outdoor</option>
                </select>
              </label>
            </div>
            <label className="field">
              <span className="field-label">Description</span>
              <input
                className="field-input"
                value={newRoom.description}
                onChange={(event) =>
                  setNewRoom((prev) => ({ ...prev, description: event.target.value }))
                }
                placeholder="What happens in this room?"
              />
            </label>
            <div className="field-grid-3">
              <label className="field">
                <span className="field-label">Floor</span>
                <input
                  className="field-input"
                  type="number"
                  step="1"
                  value={newRoom.floor}
                  onChange={(event) => setNewRoom((prev) => ({ ...prev, floor: event.target.value }))}
                />
              </label>
              <label className="field">
                <span className="field-label">X</span>
                <input
                  className="field-input"
                  type="number"
                  step="0.1"
                  value={newRoom.x}
                  onChange={(event) => setNewRoom((prev) => ({ ...prev, x: event.target.value }))}
                />
              </label>
              <label className="field">
                <span className="field-label">Y (elevation)</span>
                <input
                  className="field-input"
                  type="number"
                  step="0.1"
                  value={newRoom.y}
                  onChange={(event) => setNewRoom((prev) => ({ ...prev, y: event.target.value }))}
                />
              </label>
              <label className="field">
                <span className="field-label">Z</span>
                <input
                  className="field-input"
                  type="number"
                  step="0.1"
                  value={newRoom.z}
                  onChange={(event) => setNewRoom((prev) => ({ ...prev, z: event.target.value }))}
                />
              </label>
              <label className="field">
                <span className="field-label">Width</span>
                <input
                  className="field-input"
                  type="number"
                  step="0.1"
                  min={0.5}
                  value={newRoom.width}
                  onChange={(event) =>
                    setNewRoom((prev) => ({ ...prev, width: event.target.value }))
                  }
                />
              </label>
              <label className="field">
                <span className="field-label">Depth</span>
                <input
                  className="field-input"
                  type="number"
                  step="0.1"
                  min={0.5}
                  value={newRoom.depth}
                  onChange={(event) =>
                    setNewRoom((prev) => ({ ...prev, depth: event.target.value }))
                  }
                />
              </label>
            </div>
            <div className="field-grid-2">
              <label className="field">
                <span className="field-label">Room color</span>
                <div className="color-input-row">
                  <input
                    type="color"
                    value={newRoom.color}
                    onChange={(event) =>
                      setNewRoom((prev) => ({ ...prev, color: event.target.value }))
                    }
                    aria-label="Room color picker"
                  />
                  <input
                    className="field-input"
                    value={newRoom.color}
                    onChange={(event) =>
                      setNewRoom((prev) => ({ ...prev, color: event.target.value }))
                    }
                  />
                </div>
              </label>
              <div className="add-room-actions">
                <button type="submit" className="btn btn-primary" disabled={creating}>
                  {creating ? <span className="spinner" aria-hidden="true" /> : null}
                  {creating ? "Adding room…" : "Add room"}
                </button>
              </div>
            </div>
          </form>
        </section>
      )}

      {roomActionError ? (
        <div className="banner banner-error" role="alert">
          <strong>Room update failed</strong>
          <span>{roomActionError}</span>
        </div>
      ) : null}
      {roomActionOk ? (
        <div className="banner banner-ok" role="status">
          <strong>Saved</strong>
          <span>{roomActionOk}</span>
        </div>
      ) : null}

      <section aria-label="Hub rooms">
        <div className="section-head">
          <div>
            <p className="eyebrow">
              <span className="eyebrow-dot" aria-hidden="true" />
              Mapped spaces
            </p>
            <h2>{rooms.length} hub rooms</h2>
          </div>
          <p className="section-copy">
            Upload a .glb scan per room (POST /api/uploads → PATCH /api/rooms/[id]) to unlock the
            3D Scan view on the hub map.
          </p>
        </div>

        <div className="rooms-grid">
          {rooms.map((room) => {
            const isEditing = editingId === room.id;
            return (
              <article key={room.id} className="room-card panel">
                <div className="room-card-head">
                  <div className="room-title-row">
                    <span
                      className="room-swatch"
                      style={{ backgroundColor: room.color }}
                      aria-hidden="true"
                    />
                    <div>
                      <h3>{room.name}</h3>
                      <code className="room-id">{room.id}</code>
                    </div>
                  </div>
                  <div className="room-badges">
                    <span className="badge badge-muted">Floor {room.floor}</span>
                    <span
                      className={`badge ${
                        room.zoneType === "outdoor" ? "badge-ok" : "badge-accent"
                      }`}
                    >
                      {room.zoneType}
                    </span>
                  </div>
                </div>

                {room.description ? <p className="room-description">{room.description}</p> : null}

                <dl className="room-meta-grid">
                  <div>
                    <dt>Coordinates</dt>
                    <dd>
                      x {formatNumber(room.x)} · y {formatNumber(room.y)} · z{" "}
                      {formatNumber(room.z)}
                    </dd>
                  </div>
                  <div>
                    <dt>Size</dt>
                    <dd>
                      {formatNumber(room.width)} × {formatNumber(room.depth)}
                    </dd>
                  </div>
                  <div>
                    <dt>Color</dt>
                    <dd>
                      <span className="room-color-code">{room.color}</span>
                    </dd>
                  </div>
                  <div>
                    <dt>3D scan</dt>
                    <dd>
                      {room.scanGlbUrl ? (
                        <span className="scan-badge is-ready">.glb linked</span>
                      ) : (
                        <span className="scan-badge">No scan yet</span>
                      )}
                    </dd>
                  </div>
                </dl>

                {room.scanGlbUrl ? (
                  <p className="field-hint">
                    Visible in the 3D map “3D Scan” toggle ·{" "}
                    <a
                      href={room.scanGlbUrl}
                      className="text-link"
                      target="_blank"
                      rel="noreferrer"
                    >
                      {room.scanGlbUrl.split("/").pop()}
                    </a>
                  </p>
                ) : null}

                {canManage ? (
                  <div className="room-actions">
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={() => (isEditing ? setEditingId(null) : startEditing(room))}
                    >
                      {isEditing ? "Close editor" : "Edit room"}
                    </button>
                    <label className="btn btn-quiet btn-sm upload-btn">
                      {scanBusyId === room.id ? (
                        <>
                          <span className="spinner" aria-hidden="true" />
                          Uploading…
                        </>
                      ) : room.scanGlbUrl ? (
                        "Replace .glb scan"
                      ) : (
                        "Upload .glb scan"
                      )}
                      <input
                        type="file"
                        accept=".glb,model/gltf-binary"
                        hidden
                        disabled={scanBusyId === room.id}
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (file) void handleScanUpload(room, file);
                        }}
                      />
                    </label>
                    {room.scanGlbUrl ? (
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm"
                        onClick={() => void handleRemoveScan(room)}
                        disabled={scanBusyId === room.id}
                      >
                        Remove scan
                      </button>
                    ) : null}
                  </div>
                ) : null}

                {isEditing ? (
                  <form className="room-edit-form" onSubmit={(event) => handleSaveRoom(event, room)}>
                    <div className="field-grid-2">
                      <label className="field">
                        <span className="field-label">Name</span>
                        <input
                          className="field-input"
                          value={editForm.name}
                          onChange={(event) =>
                            setEditForm((prev) => ({ ...prev, name: event.target.value }))
                          }
                          required
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">Description</span>
                        <input
                          className="field-input"
                          value={editForm.description}
                          onChange={(event) =>
                            setEditForm((prev) => ({ ...prev, description: event.target.value }))
                          }
                        />
                      </label>
                    </div>
                    <div className="field-grid-3">
                      <label className="field">
                        <span className="field-label">Floor</span>
                        <input
                          className="field-input"
                          type="number"
                          step="1"
                          value={editForm.floor}
                          onChange={(event) =>
                            setEditForm((prev) => ({ ...prev, floor: event.target.value }))
                          }
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">Zone type</span>
                        <select
                          className="field-select"
                          value={editForm.zoneType}
                          onChange={(event) =>
                            setEditForm((prev) => ({ ...prev, zoneType: event.target.value }))
                          }
                        >
                          <option value="indoor">Indoor</option>
                          <option value="outdoor">Outdoor</option>
                        </select>
                      </label>
                      <label className="field">
                        <span className="field-label">Color</span>
                        <div className="color-input-row">
                          <input
                            type="color"
                            value={editForm.color}
                            onChange={(event) =>
                              setEditForm((prev) => ({ ...prev, color: event.target.value }))
                            }
                            aria-label="Room color picker"
                          />
                          <input
                            className="field-input"
                            value={editForm.color}
                            onChange={(event) =>
                              setEditForm((prev) => ({ ...prev, color: event.target.value }))
                            }
                          />
                        </div>
                      </label>
                    </div>
                    <div className="field-grid-3">
                      <label className="field">
                        <span className="field-label">X</span>
                        <input
                          className="field-input"
                          type="number"
                          step="0.1"
                          value={editForm.x}
                          onChange={(event) =>
                            setEditForm((prev) => ({ ...prev, x: event.target.value }))
                          }
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">Y</span>
                        <input
                          className="field-input"
                          type="number"
                          step="0.1"
                          value={editForm.y}
                          onChange={(event) =>
                            setEditForm((prev) => ({ ...prev, y: event.target.value }))
                          }
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">Z</span>
                        <input
                          className="field-input"
                          type="number"
                          step="0.1"
                          value={editForm.z}
                          onChange={(event) =>
                            setEditForm((prev) => ({ ...prev, z: event.target.value }))
                          }
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">Width</span>
                        <input
                          className="field-input"
                          type="number"
                          step="0.1"
                          min={0.5}
                          value={editForm.width}
                          onChange={(event) =>
                            setEditForm((prev) => ({ ...prev, width: event.target.value }))
                          }
                        />
                      </label>
                      <label className="field">
                        <span className="field-label">Depth</span>
                        <input
                          className="field-input"
                          type="number"
                          step="0.1"
                          min={0.5}
                          value={editForm.depth}
                          onChange={(event) =>
                            setEditForm((prev) => ({ ...prev, depth: event.target.value }))
                          }
                        />
                      </label>
                    </div>
                    <div className="editor-actions">
                      <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdit}>
                        {savingEdit ? <span className="spinner" aria-hidden="true" /> : null}
                        {savingEdit ? "Saving…" : "Save room"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm"
                        onClick={() => setEditingId(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : null}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
