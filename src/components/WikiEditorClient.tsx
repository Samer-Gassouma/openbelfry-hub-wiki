"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FormEvent } from "react";

import type { Room, WikiMedia, WikiPage } from "@/lib/db";
import {
  CATEGORY_OPTIONS,
  ROLE_META,
  ROLE_OPTIONS,
  isImageMedia,
  isVideoMedia,
  type UploadResponse,
} from "@/lib/hub-constants";
import type { HubRole } from "@/lib/types";

import { DemoRoleButtons } from "./DemoRoleButtons";
import { WalkAndTalkStudio } from "./WalkAndTalkStudio";
import { useHubSession } from "./useHubSession";

interface WikiEditorClientProps {
  mode: "create" | "edit";
  rooms: Room[];
  page?: WikiPage;
}

function round3(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

function parseNumberOr(value: string, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseNullableNumber(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

export function WikiEditorClient({ mode, rooms, page }: WikiEditorClientProps) {
  const router = useRouter();
  const { session, loading } = useHubSession();

  const [tab, setTab] = useState<"standard" | "walk">("standard");
  const [title, setTitle] = useState(page?.title ?? "");
  const [summary, setSummary] = useState(page?.summary ?? "");
  const [category, setCategory] = useState(page?.category ?? "space");
  const [markdownBody, setMarkdownBody] = useState(page?.markdownBody ?? "");
  const [rules, setRules] = useState<string[]>(
    page && page.rules.length > 0 ? page.rules : [""],
  );
  const [requiredRole, setRequiredRole] = useState<HubRole>(page?.requiredRole ?? "member");
  const [stewardContact, setStewardContact] = useState(page?.stewardContact ?? "");
  const [locationMode, setLocationMode] = useState<"indoor" | "outdoor">(
    page?.locationMode ?? "indoor",
  );
  const [roomId, setRoomId] = useState(page?.roomId ?? "");
  const [pinX, setPinX] = useState(round3(page?.pinX ?? 0));
  const [pinY, setPinY] = useState(round3(page?.pinY ?? 0.9));
  const [pinZ, setPinZ] = useState(round3(page?.pinZ ?? 0));
  const [lat, setLat] = useState(page?.lat !== null && page?.lat !== undefined ? String(page.lat) : "");
  const [lng, setLng] = useState(page?.lng !== null && page?.lng !== undefined ? String(page.lng) : "");
  const [altitude, setAltitude] = useState(
    page?.altitude !== null && page?.altitude !== undefined ? String(page.altitude) : "",
  );
  const [heading, setHeading] = useState(
    page?.heading !== null && page?.heading !== undefined ? String(page.heading) : "",
  );
  const [media, setMedia] = useState<WikiMedia[]>(page?.media ?? []);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [selectedRoomHint, setSelectedRoomHint] = useState<string | null>(null);

  function handleRoomChange(nextRoomId: string) {
    setRoomId(nextRoomId);
    const room = rooms.find((item) => item.id === nextRoomId);
    if (!room) {
      setSelectedRoomHint(null);
      return;
    }
    setPinX(round3(room.x));
    setPinY(round3(room.y + 0.9));
    setPinZ(round3(room.z));
    if (room.zoneType === "outdoor") {
      setLocationMode("outdoor");
      setSelectedRoomHint(`Auto-filled outdoor pin from ${room.name}.`);
    } else {
      setLocationMode("indoor");
      setSelectedRoomHint(`Auto-filled pin coordinates from ${room.name}.`);
    }
  }

  function updateRule(index: number, value: string) {
    setRules((previous) => previous.map((rule, i) => (i === index ? value : rule)));
  }

  function removeRule(index: number) {
    setRules((previous) => {
      const next = previous.filter((_, i) => i !== index);
      return next.length > 0 ? next : [""];
    });
  }

  async function handleMediaFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setUploadError(null);
    try {
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.append("file", file);
        const response = await fetch("/api/uploads", { method: "POST", body: form });
        const data = (await response.json().catch(() => null)) as
          | (UploadResponse & { message?: string })
          | null;
        if (!response.ok || !data?.url) {
          throw new Error(data?.message || `Upload failed for ${file.name}.`);
        }
        const type = data.mimeType.startsWith("image/")
          ? "image"
          : data.mimeType.startsWith("video/")
            ? "video"
            : data.mimeType;
        setMedia((previous) => [...previous, { url: data.url, type, alt: file.name }]);
      }
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    if (!title.trim()) {
      setSubmitError("Title is required.");
      return;
    }
    if (!category.trim()) {
      setSubmitError("Category is required.");
      return;
    }
    setSubmitting(true);
    setSubmitError(null);

    const payload = {
      title: title.trim(),
      summary: summary.trim(),
      category,
      markdownBody,
      requiredRole,
      stewardContact: stewardContact.trim(),
      rules: rules.map((rule) => rule.trim()).filter(Boolean),
      media,
      locationMode,
      roomId: roomId || null,
      pinX: parseNumberOr(pinX, 0),
      pinY: parseNumberOr(pinY, 0),
      pinZ: parseNumberOr(pinZ, 0),
      lat: locationMode === "outdoor" ? parseNullableNumber(lat) : null,
      lng: locationMode === "outdoor" ? parseNullableNumber(lng) : null,
      altitude: locationMode === "outdoor" ? parseNullableNumber(altitude) : null,
      heading: locationMode === "outdoor" ? parseNullableNumber(heading) : null,
    };

    try {
      const endpoint =
        mode === "edit" && page ? `/api/wiki/${encodeURIComponent(page.slug)}` : "/api/wiki";
      const response = await fetch(endpoint, {
        method: mode === "edit" ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => null)) as
        | { page?: WikiPage; message?: string }
        | null;
      if (!response.ok || !data?.page) {
        throw new Error(data?.message || `Save failed (${response.status}).`);
      }
      router.push(`/wiki/${data.page.slug}`);
      router.refresh();
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Could not save the wiki page.");
      setSubmitting(false);
    }
  }

  const backHref = mode === "edit" && page ? `/wiki/${page.slug}` : "/";
  const canEdit = Boolean(session?.canEdit);

  return (
    <div className="editor-page">
      <div className="wiki-topbar">
        <Link href={backHref} className="back-link">
          ← {mode === "edit" ? "Back to guide" : "Back to Explore Hub"}
        </Link>
      </div>

      <header className="editor-header">
        <p className="eyebrow">
          <span className="eyebrow-dot" aria-hidden="true" />
          Member authoring
        </p>
        <h1>{mode === "edit" ? "Edit wiki guide" : "Create a wiki guide"}</h1>
        <p className="lead-sm">
          Write a structured guide with rules, role requirements, media, and a 3D map pin — or
          record a Walk-and-Talk video and let AI draft the page for you to review and publish.
        </p>
      </header>

      {loading && !session ? (
        <div className="panel loading-card">
          <span className="spinner" aria-hidden="true" />
          Checking your Belfry session…
        </div>
      ) : !canEdit ? (
        <section className="access-card panel">
          <span className="access-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
              <rect x="5" y="10" width="14" height="10" rx="2.5" />
              <path d="M8 10V7.5a4 4 0 0 1 8 0V10" />
              <circle cx="12" cy="15" r="1.3" fill="currentColor" stroke="none" />
            </svg>
          </span>
          <h2>{session?.authenticated ? "Member access required" : "Sign in to author wiki guides"}</h2>
          <p>
            {session?.authenticated
              ? `You are signed in as a ${session.role}. Creating and editing wiki pages requires a member, host, or admin role.`
              : "Creating and editing wiki pages requires a Belfry member, host, or admin role. Sign in with Belfry to continue."}
          </p>
          <div className="access-actions">
            <a href="/api/auth/login" className="btn btn-primary">
              Sign in with Belfry
            </a>
            {session?.demoEnabled ? (
              <div className="access-demo">
                <span className="meta-label">Local demo role</span>
                <DemoRoleButtons roles={["member", "host", "admin"]} />
              </div>
            ) : null}
          </div>
        </section>
      ) : (
        <>
          {mode === "create" ? (
            <div className="editor-tabs" role="tablist" aria-label="Creation mode">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "standard"}
                className={`editor-tab${tab === "standard" ? " is-active" : ""}`}
                onClick={() => setTab("standard")}
              >
                <strong>Standard Editor</strong>
                <span>Markdown, rules, room/outdoor location &amp; media uploads</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "walk"}
                className={`editor-tab${tab === "walk" ? " is-active" : ""}`}
                onClick={() => setTab("walk")}
              >
                <strong>Walk-and-Talk Video → AI Wiki</strong>
                <span>Record or upload a walkthrough, capture sensors, review &amp; publish</span>
              </button>
            </div>
          ) : null}

          {mode === "edit" || tab === "standard" ? (
            <form className="editor-form panel" onSubmit={handleSubmit}>
              {submitError ? (
                <div className="banner banner-error" role="alert">
                  <strong>Could not save</strong>
                  <span>{submitError}</span>
                </div>
              ) : null}

              <div className="field-grid-2">
                <label className="field">
                  <span className="field-label">Title *</span>
                  <input
                    className="field-input"
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder="e.g. Laser Cutter Safety & Setup"
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Category *</span>
                  <select
                    className="field-select"
                    value={category}
                    onChange={(event) => setCategory(event.target.value)}
                  >
                    {CATEGORY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="field">
                <span className="field-label">Summary</span>
                <input
                  className="field-input"
                  value={summary}
                  onChange={(event) => setSummary(event.target.value)}
                  placeholder="One or two sentences shown on cards and search results."
                />
              </label>

              <label className="field">
                <span className="field-label">Markdown body</span>
                <textarea
                  className="field-textarea"
                  rows={13}
                  value={markdownBody}
                  onChange={(event) => setMarkdownBody(event.target.value)}
                  placeholder={"# Guide title\n\nWrite practical steps, context, and tips. Use **bold**, `code`, lists, and [links](https://example.com)."}
                />
                <span className="field-hint">
                  Supports headings, paragraphs, bold, inline code, bullet/numbered lists, quotes, and links.
                </span>
              </label>

              <div className="field">
                <span className="field-label">House rules</span>
                <div className="rules-editor">
                  {rules.map((rule, index) => (
                    <div className="rules-editor-row" key={index}>
                      <input
                        className="field-input"
                        value={rule}
                        onChange={(event) => updateRule(index, event.target.value)}
                        placeholder={`Rule ${index + 1} — short and actionable`}
                      />
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm"
                        onClick={() => removeRule(index)}
                        disabled={rules.length === 1 && rules[0] === ""}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setRules((previous) => [...previous, ""])}
                  >
                    + Add rule
                  </button>
                </div>
              </div>

              <div className="field-grid-2">
                <label className="field">
                  <span className="field-label">Required role</span>
                  <select
                    className="field-select"
                    value={requiredRole}
                    onChange={(event) => setRequiredRole(event.target.value as HubRole)}
                  >
                    {ROLE_OPTIONS.map((role) => (
                      <option key={role} value={role}>
                        {ROLE_META[role].label} — {ROLE_META[role].description}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Steward contact</span>
                  <input
                    className="field-input"
                    value={stewardContact}
                    onChange={(event) => setStewardContact(event.target.value)}
                    placeholder="steward@hackthehub.local"
                  />
                </label>
              </div>

              <fieldset className="editor-fieldset">
                <legend className="field-label">Location</legend>
                <div className="segmented" role="group" aria-label="Location mode">
                  <button
                    type="button"
                    className={`segment${locationMode === "indoor" ? " is-active" : ""}`}
                    onClick={() => setLocationMode("indoor")}
                  >
                    Indoor room
                  </button>
                  <button
                    type="button"
                    className={`segment${locationMode === "outdoor" ? " is-active" : ""}`}
                    onClick={() => setLocationMode("outdoor")}
                  >
                    Outdoor GPS
                  </button>
                </div>

                {locationMode === "indoor" ? (
                  <div className="field">
                    <label className="field">
                      <span className="field-label">Indoor room picker</span>
                      <select
                        className="field-select"
                        value={roomId}
                        onChange={(event) => handleRoomChange(event.target.value)}
                      >
                        <option value="">No room selected</option>
                        {rooms.map((room) => (
                          <option key={room.id} value={room.id}>
                            {room.name} · Floor {room.floor}
                            {room.zoneType === "outdoor" ? " · outdoor" : ""}
                          </option>
                        ))}
                      </select>
                      <span className="field-hint">
                        Selecting a room auto-populates the 3D pin coordinates from its centre.
                      </span>
                    </label>
                  </div>
                ) : (
                  <div className="field-grid-3">
                    <label className="field">
                      <span className="field-label">Latitude</span>
                      <input
                        className="field-input"
                        type="number"
                        step="0.0001"
                        value={lat}
                        onChange={(event) => setLat(event.target.value)}
                        placeholder="48.2082"
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Longitude</span>
                      <input
                        className="field-input"
                        type="number"
                        step="0.0001"
                        value={lng}
                        onChange={(event) => setLng(event.target.value)}
                        placeholder="16.3738"
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Altitude (m)</span>
                      <input
                        className="field-input"
                        type="number"
                        step="1"
                        value={altitude}
                        onChange={(event) => setAltitude(event.target.value)}
                        placeholder="171"
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Heading (°)</span>
                      <input
                        className="field-input"
                        type="number"
                        step="1"
                        value={heading}
                        onChange={(event) => setHeading(event.target.value)}
                        placeholder="0"
                      />
                    </label>
                  </div>
                )}

                <div className="field-grid-3">
                  <label className="field">
                    <span className="field-label">Pin X</span>
                    <input
                      className="field-input"
                      type="number"
                      step="0.1"
                      value={pinX}
                      onChange={(event) => setPinX(event.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Pin Y</span>
                    <input
                      className="field-input"
                      type="number"
                      step="0.1"
                      value={pinY}
                      onChange={(event) => setPinY(event.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Pin Z</span>
                    <input
                      className="field-input"
                      type="number"
                      step="0.1"
                      value={pinZ}
                      onChange={(event) => setPinZ(event.target.value)}
                    />
                  </label>
                </div>
                {selectedRoomHint ? <p className="field-hint is-success">{selectedRoomHint}</p> : null}
              </fieldset>

              <div className="field">
                <span className="field-label">Photos &amp; video</span>
                <div className="upload-row">
                  <label className="btn btn-secondary btn-sm upload-btn">
                    {uploading ? <span className="spinner" aria-hidden="true" /> : null}
                    {uploading ? "Uploading…" : "Upload photos / video"}
                    <input
                      type="file"
                      accept="image/*,video/*"
                      multiple
                      hidden
                      disabled={uploading}
                      onChange={(event) => {
                        void handleMediaFiles(event.target.files);
                        event.target.value = "";
                      }}
                    />
                  </label>
                  <span className="field-hint">
                    Stored via POST /api/uploads (images, video up to 250 MB).
                  </span>
                </div>
                {uploadError ? <p className="inline-error">{uploadError}</p> : null}
                {media.length > 0 ? (
                  <ul className="media-list">
                    {media.map((item, index) => (
                      <li key={`${item.url}-${index}`} className="media-item">
                        <span className="media-item-thumb">
                          {isVideoMedia(item) ? (
                            <span className="media-video-glyph" aria-hidden="true">
                              ▶
                            </span>
                          ) : isImageMedia(item) ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img src={item.url} alt={item.alt ?? ""} />
                          ) : (
                            <span className="media-video-glyph" aria-hidden="true">
                              ●
                            </span>
                          )}
                        </span>
                        <span className="media-item-meta">
                          <strong>{item.alt || item.caption || item.url.split("/").pop()}</strong>
                          <span>{item.type || "media"} · {item.url}</span>
                        </span>
                        <button
                          type="button"
                          className="btn btn-quiet btn-sm"
                          onClick={() =>
                            setMedia((previous) => previous.filter((_, i) => i !== index))
                          }
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              <div className="editor-actions">
                <button type="submit" className="btn btn-primary btn-lg" disabled={submitting}>
                  {submitting ? <span className="spinner" aria-hidden="true" /> : null}
                  {submitting
                    ? "Saving…"
                    : mode === "edit"
                      ? "Save changes"
                      : "Publish wiki guide"}
                </button>
                <Link href={backHref} className="btn btn-quiet">
                  Cancel
                </Link>
              </div>
            </form>
          ) : (
            <WalkAndTalkStudio rooms={rooms} />
          )}
        </>
      )}
    </div>
  );
}
