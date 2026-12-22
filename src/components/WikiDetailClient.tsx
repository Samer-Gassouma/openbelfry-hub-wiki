"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import type { Room, WikiPage, WikiRevision } from "@/lib/db";
import {
  ROLE_META,
  categoryClass,
  categoryLabel,
  formatCoord,
  formatDate,
  getVideoUrl,
  isImageMedia,
  isOutdoorPage,
  roleClass,
  type RevisionsResponse,
} from "@/lib/hub-constants";

import { Markdown } from "./Markdown";
import { VideoHighlightPlayer } from "./VideoHighlightPlayer";
import { useHubSession } from "./useHubSession";

interface WikiDetailClientProps {
  page: WikiPage;
  room: Room | null;
}

export function WikiDetailClient({ page, room }: WikiDetailClientProps) {
  const { session } = useHubSession();
  const [checkedRules, setCheckedRules] = useState<Record<number, boolean>>({});
  const [revisions, setRevisions] = useState<WikiRevision[] | null>(null);
  const [revLoading, setRevLoading] = useState(false);
  const [revError, setRevError] = useState<string | null>(null);

  const videoUrl = useMemo(() => getVideoUrl(page.media), [page.media]);
  const photos = useMemo(() => page.media.filter(isImageMedia), [page.media]);
  const poster = useMemo(
    () =>
      page.highlights.find((highlight) => highlight.thumbnail_url)?.thumbnail_url ??
      photos[0]?.url ??
      null,
    [page.highlights, photos],
  );

  const outdoor = isOutdoorPage(page, room);
  const hasVideoSection = Boolean(videoUrl) || page.highlights.length > 0;
  const stewardIsEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(page.stewardContact.trim());

  async function handleRevisionsToggle(event: React.SyntheticEvent<HTMLDetailsElement>) {
    const open = event.currentTarget.open;
    if (!open || revisions !== null || revLoading) return;
    setRevLoading(true);
    setRevError(null);
    try {
      const response = await fetch(`/api/wiki/${encodeURIComponent(page.slug)}/revisions`, {
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`Could not load revisions (${response.status}).`);
      const data = (await response.json()) as RevisionsResponse;
      setRevisions(data.revisions);
    } catch (error) {
      setRevError(error instanceof Error ? error.message : "Could not load revisions.");
    } finally {
      setRevLoading(false);
    }
  }

  return (
    <div className="wiki-page">
      <div className="wiki-topbar">
        <Link href="/" className="back-link">
          ← Explore Hub
        </Link>
        <div className="wiki-topbar-actions">
          {session?.canEdit ? (
            <Link href={`/wiki/${page.slug}/edit`} className="btn btn-secondary btn-sm">
              Edit guide
            </Link>
          ) : null}
          <Link
            href={`/?pin=${encodeURIComponent(page.slug)}`}
            className="btn btn-quiet btn-sm"
          >
            Show on 3D map
          </Link>
        </div>
      </div>

      <header className="wiki-header">
        <div className="wiki-header-badges">
          <span className={`cat-badge ${categoryClass(page.category)}`}>
            {categoryLabel(page.category)}
          </span>
          <span className={`role-badge ${roleClass(page.requiredRole)}`}>
            {page.requiredRole} required
          </span>
          <span className={`loc-badge${outdoor ? " is-outdoor" : ""}`}>
            {outdoor ? "Outdoor" : room?.name ?? "Hub guide"}
          </span>
          {page.status !== "published" ? (
            <span className="badge badge-warn">{page.status}</span>
          ) : null}
        </div>
        <h1>{page.title}</h1>
        {page.summary ? <p className="wiki-summary">{page.summary}</p> : null}
        <p className="wiki-byline">
          By {page.authorName || "Hub community"} · Updated {formatDate(page.updatedAt)} ·{" "}
          <code>{page.slug}</code>
        </p>
      </header>

      <div className="wiki-layout">
        <article className="wiki-article panel">
          {hasVideoSection ? (
            <section className="wiki-media-section" aria-label="Video highlights">
              <div className="section-head compact">
                <div>
                  <p className="eyebrow">
                    <span className="eyebrow-dot" aria-hidden="true" />
                    Video guide
                  </p>
                  <h2>Highlights &amp; walkthrough</h2>
                </div>
              </div>
              <VideoHighlightPlayer
                src={videoUrl}
                poster={poster}
                highlights={page.highlights}
                title={page.title}
              />
            </section>
          ) : null}

          {photos.length > 0 ? (
            <section className="media-gallery-section" aria-label="Photos">
              <h2>Photos</h2>
              <div className="media-gallery">
                {photos.map((photo, index) => (
                  <figure key={`${photo.url}-${index}`} className="media-figure">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photo.url}
                      alt={photo.alt || photo.caption || `${page.title} photo ${index + 1}`}
                      loading="lazy"
                    />
                    {photo.caption ? <figcaption>{photo.caption}</figcaption> : null}
                  </figure>
                ))}
              </div>
            </section>
          ) : null}

          <section className="wiki-body-section" aria-label="Guide body">
            {page.markdownBody.trim() ? (
              <Markdown source={page.markdownBody} />
            ) : (
              <p className="side-hint">No body content has been written for this guide yet.</p>
            )}
          </section>
        </article>

        <aside className="wiki-aside">
          <section className="side-card panel">
            <span className="meta-label">Required role</span>
            <div className="side-role-row">
              <span className={`role-badge big ${roleClass(page.requiredRole)}`}>
                {page.requiredRole}
              </span>
              <span className="side-hint">{ROLE_META[page.requiredRole]?.description}</span>
            </div>
          </section>

          <section className="side-card panel">
            <div className="side-card-head">
              <span className="meta-label">Rules checklist</span>
              <span className="side-count">{page.rules.length}</span>
            </div>
            {page.rules.length > 0 ? (
              <div className="checklist">
                {page.rules.map((rule, index) => (
                  <label
                    key={`${index}-${rule.slice(0, 16)}`}
                    className={`check-row${checkedRules[index] ? " is-checked" : ""}`}
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(checkedRules[index])}
                      onChange={() =>
                        setCheckedRules((previous) => ({
                          ...previous,
                          [index]: !previous[index],
                        }))
                      }
                    />
                    <span>{rule}</span>
                  </label>
                ))}
              </div>
            ) : (
              <p className="side-hint">No special rules listed for this guide.</p>
            )}
          </section>

          {page.stewardContact ? (
            <section className="side-card panel steward-callout">
              <span className="meta-label">Steward contact</span>
              <p>
                {stewardIsEmail ? (
                  <a href={`mailto:${page.stewardContact.trim()}`} className="text-link">
                    {page.stewardContact}
                  </a>
                ) : (
                  page.stewardContact
                )}
              </p>
              <span className="side-hint">
                Reach out for access, bookings, or damaged equipment.
              </span>
            </section>
          ) : null}

          <section className="side-card panel location-card">
            <span className="meta-label">Location</span>
            {page.locationMode === "outdoor" ? (
              <div className="location-grid">
                <div>
                  <span>Latitude</span>
                  <strong>{formatCoord(page.lat)}</strong>
                </div>
                <div>
                  <span>Longitude</span>
                  <strong>{formatCoord(page.lng)}</strong>
                </div>
                <div>
                  <span>Altitude</span>
                  <strong>{page.altitude !== null ? `${page.altitude} m` : "—"}</strong>
                </div>
                <div>
                  <span>Heading</span>
                  <strong>{page.heading !== null ? `${Math.round(page.heading)}°` : "—"}</strong>
                </div>
              </div>
            ) : (
              <div className="location-indoor">
                <strong>{room?.name ?? "Unassigned room"}</strong>
                {room?.description ? <p className="side-hint">{room.description}</p> : null}
                <p className="coords-line">
                  3D pin: x {formatCoord(page.pinX, 2)} · y {formatCoord(page.pinY, 2)} · z{" "}
                  {formatCoord(page.pinZ, 2)}
                </p>
              </div>
            )}
            <Link
              href={`/?pin=${encodeURIComponent(page.slug)}`}
              className="btn btn-quiet btn-sm"
            >
              Show on 3D map
            </Link>
          </section>

          <section className="side-card panel revisions-card">
            <details className="rev-details" onToggle={handleRevisionsToggle}>
              <summary>
                <span className="meta-label">Revision history</span>
                <span className="rev-chevron" aria-hidden="true">
                  ▾
                </span>
              </summary>
              <div className="rev-body">
                {revLoading ? <p className="side-hint">Loading revisions…</p> : null}
                {revError ? <p className="inline-error">{revError}</p> : null}
                {revisions ? (
                  <ol className="rev-list">
                    {revisions.map((revision) => (
                      <li key={revision.id} className="rev-item">
                        <span className="rev-version">v{revision.version}</span>
                        <div>
                          <strong>{revision.authorName || "Unknown author"}</strong>
                          <span>{formatDate(revision.createdAt)}</span>
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : null}
                {!revLoading && !revisions && !revError ? (
                  <p className="side-hint">Open to load saved versions.</p>
                ) : null}
              </div>
            </details>
          </section>
        </aside>
      </div>
    </div>
  );
}
