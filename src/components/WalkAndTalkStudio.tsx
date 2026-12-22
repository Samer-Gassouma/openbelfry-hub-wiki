"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import type { Room, WikiHighlight, WikiPage } from "@/lib/db";
import {
  CATEGORY_OPTIONS,
  ROLE_META,
  ROLE_OPTIONS,
  formatCoord,
  formatTimestamp,
  type VideoAnalyzeResponse,
} from "@/lib/hub-constants";
import type { HubRole } from "@/lib/types";

import { VideoHighlightPlayer } from "./VideoHighlightPlayer";

interface WalkAndTalkStudioProps {
  rooms: Room[];
}

interface SensorState {
  lat: number | null;
  lng: number | null;
  altitude: number | null;
  heading: number | null;
  gpsStatus: "locating" | "ready" | "denied" | "unavailable";
  headingStatus: "idle" | "ready" | "permission" | "unavailable";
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

/**
 * Walk-and-Talk video → AI wiki studio:
 * upload or in-browser record, capture GPS + compass sensors, analyze with
 * POST /api/video/analyze, then review and publish the editable draft.
 */
export function WalkAndTalkStudio({ rooms }: WalkAndTalkStudioProps) {
  const router = useRouter();

  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const orientationHandlerRef = useRef<((event: DeviceOrientationEvent) => void) | null>(null);

  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordError, setRecordError] = useState<string | null>(null);

  const [sensors, setSensors] = useState<SensorState>({
    lat: null,
    lng: null,
    altitude: null,
    heading: null,
    gpsStatus: "locating",
    headingStatus: "idle",
  });

  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<VideoAnalyzeResponse | null>(null);

  const [draftTitle, setDraftTitle] = useState("");
  const [draftSlug, setDraftSlug] = useState("");
  const [draftSummary, setDraftSummary] = useState("");
  const [draftCategory, setDraftCategory] = useState("general");
  const [draftBody, setDraftBody] = useState("");
  const [draftRules, setDraftRules] = useState<string[]>([""]);
  const [draftRole, setDraftRole] = useState<HubRole>("member");
  const [draftSteward, setDraftSteward] = useState("");
  const [draftRoomId, setDraftRoomId] = useState("");
  const [draftLocationMode, setDraftLocationMode] = useState<"indoor" | "outdoor">("indoor");
  const [draftPinX, setDraftPinX] = useState("0");
  const [draftPinY, setDraftPinY] = useState("0.9");
  const [draftPinZ, setDraftPinZ] = useState("0");
  const [draftLat, setDraftLat] = useState("");
  const [draftLng, setDraftLng] = useState("");
  const [draftAltitude, setDraftAltitude] = useState("");
  const [draftHeading, setDraftHeading] = useState("");
  const [draftHighlights, setDraftHighlights] = useState<WikiHighlight[]>([]);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);

  // Object URL preview for the selected/recorded video file.
  useEffect(() => {
    if (!videoFile) {
      setPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(videoFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [videoFile]);

  const attachOrientation = useCallback(() => {
    if (orientationHandlerRef.current) return;
    const handler = (event: DeviceOrientationEvent) => {
      if (typeof event.alpha === "number" && Number.isFinite(event.alpha)) {
        const normalized = ((event.alpha % 360) + 360) % 360;
        setSensors((previous) => ({
          ...previous,
          heading: normalized,
          headingStatus: "ready",
        }));
      }
    };
    orientationHandlerRef.current = handler;
    window.addEventListener("deviceorientation", handler, true);
  }, []);

  // Automatically capture geolocation and device heading while mounted.
  useEffect(() => {
    let watchId: number | null = null;

    if (typeof navigator !== "undefined" && "geolocation" in navigator) {
      try {
        watchId = navigator.geolocation.watchPosition(
          (position) => {
            setSensors((previous) => ({
              ...previous,
              lat: position.coords.latitude,
              lng: position.coords.longitude,
              altitude:
                typeof position.coords.altitude === "number" &&
                Number.isFinite(position.coords.altitude)
                  ? position.coords.altitude
                  : previous.altitude,
              gpsStatus: "ready",
            }));
          },
          (error) => {
            setSensors((previous) => ({
              ...previous,
              gpsStatus: error.code === error.PERMISSION_DENIED ? "denied" : "unavailable",
            }));
          },
          { enableHighAccuracy: true, maximumAge: 30000, timeout: 12000 },
        );
      } catch {
        setSensors((previous) => ({ ...previous, gpsStatus: "unavailable" }));
      }
    } else {
      setSensors((previous) => ({ ...previous, gpsStatus: "unavailable" }));
    }

    if (typeof window === "undefined" || typeof window.DeviceOrientationEvent === "undefined") {
      setSensors((previous) => ({ ...previous, headingStatus: "unavailable" }));
    } else {
      const orientationCtor = window.DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<string>;
      };
      if (typeof orientationCtor.requestPermission === "function") {
        setSensors((previous) => ({ ...previous, headingStatus: "permission" }));
      } else {
        attachOrientation();
      }
    }

    return () => {
      if (
        watchId !== null &&
        typeof navigator !== "undefined" &&
        "geolocation" in navigator
      ) {
        navigator.geolocation.clearWatch(watchId);
      }
      if (orientationHandlerRef.current) {
        window.removeEventListener("deviceorientation", orientationHandlerRef.current, true);
        orientationHandlerRef.current = null;
      }
    };
  }, [attachOrientation]);

  // Cleanup recorder / stream / timers on unmount.
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      const recorder = mediaRecorderRef.current;
      if (recorder) {
        recorder.onstop = null;
        if (recorder.state !== "inactive") {
          try {
            recorder.stop();
          } catch {
            // ignore
          }
        }
      }
    };
  }, []);

  async function enableCompass() {
    const orientationCtor =
      typeof window !== "undefined"
        ? (window.DeviceOrientationEvent as unknown as {
            requestPermission?: () => Promise<string>;
          })
        : undefined;
    if (!orientationCtor || typeof orientationCtor.requestPermission !== "function") {
      attachOrientation();
      return;
    }
    try {
      const result = await orientationCtor.requestPermission();
      if (result === "granted") {
        attachOrientation();
        setSensors((previous) => ({ ...previous, headingStatus: "idle" }));
      } else {
        setSensors((previous) => ({ ...previous, headingStatus: "unavailable" }));
      }
    } catch {
      setSensors((previous) => ({ ...previous, headingStatus: "unavailable" }));
    }
  }

  async function startRecording() {
    if (recording) return;
    setRecordError(null);
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== "function"
    ) {
      setRecordError("In-browser recording is not supported here. Upload a video file instead.");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setRecordError("MediaRecorder is not supported in this browser. Upload a video file instead.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
      streamRef.current = stream;
      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = stream;
        liveVideoRef.current.muted = true;
        const playPromise = liveVideoRef.current.play();
        if (playPromise && typeof playPromise.catch === "function") {
          playPromise.catch(() => {
            // autoplay restrictions; preview is non-critical
          });
        }
      }

      const preferredTypes = [
        "video/webm;codecs=vp9,opus",
        "video/webm;codecs=vp8,opus",
        "video/webm",
        "video/mp4",
      ];
      const supportedType = preferredTypes.find((type) => {
        try {
          return MediaRecorder.isTypeSupported(type);
        } catch {
          return false;
        }
      });
      const recorder = supportedType
        ? new MediaRecorder(stream, { mimeType: supportedType })
        : new MediaRecorder(stream);

      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const blobType = recorder.mimeType || supportedType || "video/webm";
        const blob = new Blob(chunksRef.current, { type: blobType });
        chunksRef.current = [];
        const extension = blobType.includes("mp4") ? "mp4" : "webm";
        if (blob.size > 0) {
          const file = new File([blob], `walk-and-talk-${Date.now()}.${extension}`, {
            type: blobType,
          });
          setVideoFile(file);
        }
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        mediaRecorderRef.current = null;
        setRecording(false);
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
      };
      recorder.onerror = () => {
        setRecordError("Recording failed. Try uploading a video file instead.");
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      setRecordingSeconds(0);
      timerRef.current = window.setInterval(() => {
        setRecordingSeconds((seconds) => seconds + 1);
      }, 1000);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Camera or microphone permission was blocked.";
      setRecordError(`Could not start recording: ${message}`);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }

  function stopRecording() {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      recorder.stop();
    }
  }

  async function analyzeVideo() {
    if (!videoFile) {
      setAnalyzeError("Choose or record a video first.");
      return;
    }
    if (analyzing) return;
    setAnalyzing(true);
    setAnalyzeError(null);
    setPublishError(null);

    try {
      const form = new FormData();
      form.append("video", videoFile, videoFile.name || "walk-and-talk.webm");
      const sensorPayload: Record<string, number> = {};
      if (sensors.lat !== null) sensorPayload.lat = sensors.lat;
      if (sensors.lng !== null) sensorPayload.lng = sensors.lng;
      if (sensors.altitude !== null) sensorPayload.altitude = sensors.altitude;
      if (sensors.heading !== null) sensorPayload.heading = sensors.heading;
      form.append("sensors", JSON.stringify(sensorPayload));

      const response = await fetch("/api/video/analyze", { method: "POST", body: form });
      const data = (await response.json().catch(() => null)) as
        | (VideoAnalyzeResponse & { message?: string })
        | null;
      if (!response.ok || !data || !data.video_url) {
        throw new Error(data?.message || `Video analysis failed (${response.status}).`);
      }

      setAnalysis(data);
      setDraftTitle(data.title);
      setDraftSlug("");
      setDraftSummary(data.summary);
      setDraftCategory(data.category || "general");
      setDraftBody(data.markdown_body);
      setDraftRules(Array.isArray(data.rules) && data.rules.length > 0 ? data.rules : [""]);
      setDraftRole(data.required_role || "member");
      setDraftSteward("");

      const initialRoomId = data.room_id ?? "";
      setDraftRoomId(initialRoomId);
      const room = rooms.find((item) => item.id === initialRoomId);
      if (room) {
        setDraftPinX(round3(room.x));
        setDraftPinY(round3(room.y + 0.9));
        setDraftPinZ(round3(room.z));
      } else {
        setDraftPinX("0");
        setDraftPinY("0.9");
        setDraftPinZ("0");
      }

      setDraftLocationMode(data.location_mode === "outdoor" ? "outdoor" : "indoor");
      const latValue = data.gps?.lat ?? data.sensors?.lat ?? null;
      const lngValue = data.gps?.lng ?? data.sensors?.lng ?? null;
      const altValue = data.sensors?.altitude ?? null;
      const headingValue = data.sensors?.heading ?? null;
      setDraftLat(latValue !== null && latValue !== undefined ? String(latValue) : "");
      setDraftLng(lngValue !== null && lngValue !== undefined ? String(lngValue) : "");
      setDraftAltitude(altValue !== null && altValue !== undefined ? String(altValue) : "");
      setDraftHeading(headingValue !== null && headingValue !== undefined ? String(headingValue) : "");
      setDraftHighlights(Array.isArray(data.highlights) ? data.highlights : []);
    } catch (error) {
      setAnalyzeError(error instanceof Error ? error.message : "Video analysis failed.");
    } finally {
      setAnalyzing(false);
    }
  }

  function handleDraftRoomChange(nextRoomId: string) {
    setDraftRoomId(nextRoomId);
    const room = rooms.find((item) => item.id === nextRoomId);
    if (!room) return;
    setDraftPinX(round3(room.x));
    setDraftPinY(round3(room.y + 0.9));
    setDraftPinZ(round3(room.z));
    setDraftLocationMode(room.zoneType === "outdoor" ? "outdoor" : "indoor");
  }

  function updateDraftRule(index: number, value: string) {
    setDraftRules((previous) => previous.map((rule, i) => (i === index ? value : rule)));
  }

  function updateHighlight(index: number, patch: Partial<WikiHighlight>) {
    setDraftHighlights((previous) =>
      previous.map((highlight, i) => (i === index ? { ...highlight, ...patch } : highlight)),
    );
  }

  async function publishDraft() {
    if (!analysis || publishing) return;
    if (!draftTitle.trim()) {
      setPublishError("Title is required before publishing.");
      return;
    }
    setPublishing(true);
    setPublishError(null);

    const cleanRules = draftRules.map((rule) => rule.trim()).filter(Boolean);
    const cleanHighlights: WikiHighlight[] = draftHighlights.map((highlight) => {
      const start = Math.max(0, Number.isFinite(highlight.start_sec) ? highlight.start_sec : 0);
      const end = Math.max(start, Number.isFinite(highlight.end_sec) ? highlight.end_sec : start);
      const result: WikiHighlight = {
        start_sec: start,
        end_sec: end,
        label: highlight.label.trim() || "Highlight",
      };
      if (highlight.note?.trim()) result.note = highlight.note.trim();
      if (highlight.box_2d && highlight.box_2d.length > 0) result.box_2d = highlight.box_2d;
      if (highlight.thumbnail_url) result.thumbnail_url = highlight.thumbnail_url;
      return result;
    });

    const payload = {
      title: draftTitle.trim(),
      ...(draftSlug.trim() ? { slug: draftSlug.trim() } : {}),
      summary: draftSummary.trim(),
      category: draftCategory,
      markdownBody: draftBody,
      requiredRole: draftRole,
      stewardContact: draftSteward.trim(),
      rules: cleanRules,
      roomId: draftRoomId || null,
      locationMode: draftLocationMode,
      pinX: parseNumberOr(draftPinX, 0),
      pinY: parseNumberOr(draftPinY, 0),
      pinZ: parseNumberOr(draftPinZ, 0),
      lat: parseNullableNumber(draftLat),
      lng: parseNullableNumber(draftLng),
      altitude: parseNullableNumber(draftAltitude),
      heading: parseNullableNumber(draftHeading),
      media: [
        {
          url: analysis.video_url,
          type: "video",
          caption: videoFile?.name || analysis.video_filename || "Walk-and-Talk video",
        },
      ],
      highlights: cleanHighlights,
    };

    try {
      const response = await fetch("/api/wiki", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => null)) as
        | { page?: WikiPage; message?: string }
        | null;
      if (!response.ok || !data?.page) {
        throw new Error(data?.message || `Publish failed (${response.status}).`);
      }
      router.push(`/wiki/${data.page.slug}`);
      router.refresh();
    } catch (error) {
      setPublishError(error instanceof Error ? error.message : "Could not publish the draft.");
      setPublishing(false);
    }
  }

  function resetStudio() {
    setAnalysis(null);
    setVideoFile(null);
    setAnalyzeError(null);
    setPublishError(null);
    setDraftHighlights([]);
    setDraftRules([""]);
    setDraftTitle("");
    setDraftSummary("");
    setDraftBody("");
    setDraftSlug("");
    setDraftRoomId("");
    setDraftSteward("");
  }

  const gpsReady = sensors.gpsStatus === "ready" && sensors.lat !== null && sensors.lng !== null;
  const compassReady = sensors.heading !== null;
  const aiRoomMatched = Boolean(
    analysis && analysis.room_id !== null && analysis.room_id === draftRoomId,
  );

  return (
    <div className="wnt">
      {analysis ? (
        <div className="review-screen">
          <div className={`ai-banner ${analysis.aiMode === "gemini" ? "is-ai" : "is-fallback"}`}>
            <div>
              <span className="meta-label">
                {analysis.aiMode === "gemini" ? "Gemini AI analysis" : "Fallback draft"}
              </span>
              <p>
                {analysis.aiMode === "gemini"
                  ? "Gemini analyzed the recording and drafted this wiki page. Check the fields, confirm the room and pin, then approve and publish."
                  : analysis.notice ||
                    "AI analysis ran in fallback mode. A structured draft was generated from video metadata — review and edit before publishing."}
              </p>
            </div>
            <span
              className={`source-badge ${
                analysis.aiMode === "gemini" ? "is-qdrant" : "is-fallback"
              }`}
            >
              <span className="source-dot" aria-hidden="true" />
              {analysis.aiMode === "gemini" ? "AI draft" : "fallback"}
            </span>
          </div>

          <div className="review-head">
            <div>
              <p className="eyebrow">
                <span className="eyebrow-dot" aria-hidden="true" />
                Review &amp; Publish
              </p>
              <h2>Approve the Walk-and-Talk draft</h2>
              <p className="field-hint">
                {analysis.duration_sec
                  ? `Duration ${Math.round(analysis.duration_sec)}s`
                  : "Duration unknown"}{" "}
                · {analysis.video_filename}
                {analysis.gps
                  ? ` · GPS ${formatCoord(analysis.gps.lat, 4)}, ${formatCoord(analysis.gps.lng, 4)}`
                  : ""}
              </p>
            </div>
            <button type="button" className="btn btn-quiet btn-sm" onClick={resetStudio}>
              ← Start over
            </button>
          </div>

          <section className="review-video panel">
            <VideoHighlightPlayer
              src={analysis.video_url}
              highlights={draftHighlights}
              title={draftTitle || "Walk-and-Talk walkthrough"}
            />
          </section>

          <div className="review-grid">
            <form
              className="editor-form panel"
              onSubmit={(event) => {
                event.preventDefault();
                void publishDraft();
              }}
            >
              {publishError ? (
                <div className="banner banner-error" role="alert">
                  <strong>Could not publish</strong>
                  <span>{publishError}</span>
                </div>
              ) : null}

              <div className="field-grid-2">
                <label className="field">
                  <span className="field-label">Title *</span>
                  <input
                    className="field-input"
                    value={draftTitle}
                    onChange={(event) => setDraftTitle(event.target.value)}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field-label">Slug (optional)</span>
                  <input
                    className="field-input"
                    value={draftSlug}
                    onChange={(event) => setDraftSlug(event.target.value)}
                    placeholder="auto-generated from title"
                  />
                </label>
              </div>

              <label className="field">
                <span className="field-label">Summary</span>
                <input
                  className="field-input"
                  value={draftSummary}
                  onChange={(event) => setDraftSummary(event.target.value)}
                />
              </label>

              <div className="field-grid-2">
                <label className="field">
                  <span className="field-label">Category</span>
                  <select
                    className="field-select"
                    value={draftCategory}
                    onChange={(event) => setDraftCategory(event.target.value)}
                  >
                    {CATEGORY_OPTIONS.some((option) => option.value === draftCategory) ? null : (
                      <option value={draftCategory}>{draftCategory}</option>
                    )}
                    {CATEGORY_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span className="field-label">Required role</span>
                  <select
                    className="field-select"
                    value={draftRole}
                    onChange={(event) => setDraftRole(event.target.value as HubRole)}
                  >
                    {ROLE_OPTIONS.map((role) => (
                      <option key={role} value={role}>
                        {ROLE_META[role].label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="field">
                <span className="field-label">Markdown body</span>
                <textarea
                  className="field-textarea"
                  rows={10}
                  value={draftBody}
                  onChange={(event) => setDraftBody(event.target.value)}
                />
              </label>

              <div className="field">
                <span className="field-label">Rules</span>
                <div className="rules-editor">
                  {draftRules.map((rule, index) => (
                    <div className="rules-editor-row" key={index}>
                      <input
                        className="field-input"
                        value={rule}
                        onChange={(event) => updateDraftRule(index, event.target.value)}
                        placeholder={`Rule ${index + 1}`}
                      />
                      <button
                        type="button"
                        className="btn btn-quiet btn-sm"
                        onClick={() =>
                          setDraftRules((previous) => {
                            const next = previous.filter((_, i) => i !== index);
                            return next.length > 0 ? next : [""];
                          })
                        }
                        disabled={draftRules.length === 1 && draftRules[0] === ""}
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setDraftRules((previous) => [...previous, ""])}
                  >
                    + Add rule
                  </button>
                </div>
              </div>

              <label className="field">
                <span className="field-label">Steward contact</span>
                <input
                  className="field-input"
                  value={draftSteward}
                  onChange={(event) => setDraftSteward(event.target.value)}
                  placeholder="steward@hackthehub.local"
                />
              </label>

              <fieldset className="editor-fieldset">
                <legend className="field-label">Room &amp; pin confirmation</legend>
                <div className="segmented" role="group" aria-label="Location mode">
                  <button
                    type="button"
                    className={`segment${draftLocationMode === "indoor" ? " is-active" : ""}`}
                    onClick={() => setDraftLocationMode("indoor")}
                  >
                    Indoor room
                  </button>
                  <button
                    type="button"
                    className={`segment${draftLocationMode === "outdoor" ? " is-active" : ""}`}
                    onClick={() => setDraftLocationMode("outdoor")}
                  >
                    Outdoor GPS
                  </button>
                </div>

                <label className="field">
                  <span className="field-label">
                    Confirm room / zone{" "}
                    {aiRoomMatched ? <span className="badge badge-ok">AI matched</span> : null}
                  </span>
                  <select
                    className="field-select"
                    value={draftRoomId}
                    onChange={(event) => handleDraftRoomChange(event.target.value)}
                  >
                    <option value="">No room (custom pin)</option>
                    {rooms.map((room) => (
                      <option key={room.id} value={room.id}>
                        {room.name} · Floor {room.floor}
                        {room.zoneType === "outdoor" ? " · outdoor" : ""}
                      </option>
                    ))}
                  </select>
                  <span className="field-hint">
                    Picking a room auto-fills the 3D pin from its centre.{" "}
                    {analysis.room_id
                      ? aiRoomMatched
                        ? `AI suggested ${analysis.room_id}.`
                        : `AI suggested ${analysis.room_id}; confirm or change it.`
                      : "AI did not identify a room."}
                  </span>
                </label>

                {draftLocationMode === "outdoor" ? (
                  <div className="field-grid-3">
                    <label className="field">
                      <span className="field-label">Latitude</span>
                      <input
                        className="field-input"
                        type="number"
                        step="0.0001"
                        value={draftLat}
                        onChange={(event) => setDraftLat(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Longitude</span>
                      <input
                        className="field-input"
                        type="number"
                        step="0.0001"
                        value={draftLng}
                        onChange={(event) => setDraftLng(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Altitude (m)</span>
                      <input
                        className="field-input"
                        type="number"
                        step="1"
                        value={draftAltitude}
                        onChange={(event) => setDraftAltitude(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span className="field-label">Heading (°)</span>
                      <input
                        className="field-input"
                        type="number"
                        step="1"
                        value={draftHeading}
                        onChange={(event) => setDraftHeading(event.target.value)}
                      />
                    </label>
                  </div>
                ) : null}

                <div className="field-grid-3">
                  <label className="field">
                    <span className="field-label">Pin X</span>
                    <input
                      className="field-input"
                      type="number"
                      step="0.1"
                      value={draftPinX}
                      onChange={(event) => setDraftPinX(event.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Pin Y</span>
                    <input
                      className="field-input"
                      type="number"
                      step="0.1"
                      value={draftPinY}
                      onChange={(event) => setDraftPinY(event.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span className="field-label">Pin Z</span>
                    <input
                      className="field-input"
                      type="number"
                      step="0.1"
                      value={draftPinZ}
                      onChange={(event) => setDraftPinZ(event.target.value)}
                    />
                  </label>
                </div>
              </fieldset>

              <div className="field">
                <span className="field-label">Highlights ({draftHighlights.length})</span>
                <div className="highlight-edit-list">
                  {draftHighlights.map((highlight, index) => (
                    <div className="highlight-edit-row" key={index}>
                      <div className="highlight-edit-head">
                        <span className="score-pill">#{index + 1}</span>
                        <input
                          className="field-input"
                          value={highlight.label}
                          onChange={(event) =>
                            updateHighlight(index, { label: event.target.value })
                          }
                          placeholder="Highlight label"
                        />
                      </div>
                      <div className="highlight-edit-times">
                        <label className="field">
                          <span className="field-label">Start (s)</span>
                          <input
                            className="field-input"
                            type="number"
                            step="0.1"
                            min={0}
                            value={highlight.start_sec}
                            onChange={(event) =>
                              updateHighlight(index, {
                                start_sec: Math.max(
                                  0,
                                  Number.isFinite(Number(event.target.value))
                                    ? Number(event.target.value)
                                    : 0,
                                ),
                              })
                            }
                          />
                        </label>
                        <label className="field">
                          <span className="field-label">End (s)</span>
                          <input
                            className="field-input"
                            type="number"
                            step="0.1"
                            min={0}
                            value={highlight.end_sec}
                            onChange={(event) =>
                              updateHighlight(index, {
                                end_sec: Math.max(
                                  0,
                                  Number.isFinite(Number(event.target.value))
                                    ? Number(event.target.value)
                                    : 0,
                                ),
                              })
                            }
                          />
                        </label>
                      </div>
                      <input
                        className="field-input"
                        value={highlight.note ?? ""}
                        onChange={(event) => updateHighlight(index, { note: event.target.value })}
                        placeholder="Note shown on the timeline chip"
                      />
                      {highlight.box_2d && highlight.box_2d.length >= 4 ? (
                        <span className="field-hint">
                          Bounding box: [{highlight.box_2d.join(", ")}]
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>

              <div className="editor-actions">
                <button type="submit" className="btn btn-primary btn-lg" disabled={publishing}>
                  {publishing ? <span className="spinner" aria-hidden="true" /> : null}
                  {publishing ? "Publishing…" : "Approve & Publish"}
                </button>
                <button type="button" className="btn btn-quiet" onClick={resetStudio}>
                  Discard draft
                </button>
              </div>
            </form>

            <aside className="review-aside panel">
              <span className="meta-label">Draft summary</span>
              <ul className="review-summary-list">
                <li>
                  <span>AI mode</span>
                  <strong>{analysis.aiMode === "gemini" ? "Gemini 2.5 Flash" : "Fallback draft"}</strong>
                </li>
                <li>
                  <span>Highlights</span>
                  <strong>{draftHighlights.length}</strong>
                </li>
                <li>
                  <span>Video</span>
                  <strong>{analysis.video_filename}</strong>
                </li>
                <li>
                  <span>Location mode</span>
                  <strong>{draftLocationMode}</strong>
                </li>
                <li>
                  <span>Room</span>
                  <strong>
                    {rooms.find((room) => room.id === draftRoomId)?.name ?? "Custom pin"}
                  </strong>
                </li>
                <li>
                  <span>Pin</span>
                  <strong>
                    {formatCoord(parseNumberOr(draftPinX, 0), 2)},{" "}
                    {formatCoord(parseNumberOr(draftPinY, 0), 2)},{" "}
                    {formatCoord(parseNumberOr(draftPinZ, 0), 2)}
                  </strong>
                </li>
              </ul>
              <p className="field-hint">
                Publishing creates the wiki page, revision v1, and indexes it into Qdrant semantic
                search.
              </p>
            </aside>
          </div>
        </div>
      ) : (
        <div className="wnt-grid">
          <section className="panel capture-card">
            <div className="section-head compact">
              <div>
                <p className="eyebrow">
                  <span className="eyebrow-dot" aria-hidden="true" />
                  1 · Capture
                </p>
                <h2>Record or upload a walkthrough</h2>
              </div>
            </div>

            <div className="record-stage">
              <video
                ref={liveVideoRef}
                className="record-video"
                style={{ display: recording ? "block" : "none" }}
                muted
                playsInline
              />
              {!recording && previewUrl ? (
                <video
                  key={previewUrl}
                  className="record-video"
                  src={previewUrl}
                  controls
                  playsInline
                />
              ) : null}
              {!recording && !previewUrl ? (
                <div className="record-placeholder">
                  <span>Camera preview</span>
                  <strong>No video selected</strong>
                  <span>Record with your device camera or upload an existing clip.</span>
                </div>
              ) : null}
              {recording ? (
                <span className="record-pill">
                  <span className="record-dot" aria-hidden="true" />
                  REC {formatTimestamp(recordingSeconds)}
                </span>
              ) : null}
            </div>

            <div className="record-controls">
              {recording ? (
                <button type="button" className="btn btn-danger" onClick={stopRecording}>
                  ■ Stop recording
                </button>
              ) : (
                <button type="button" className="btn btn-primary" onClick={() => void startRecording()}>
                  ● Start recording
                </button>
              )}
              <label className="btn btn-secondary upload-btn">
                Upload video
                <input
                  type="file"
                  accept="video/*"
                  hidden
                  disabled={recording}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) setVideoFile(file);
                    event.target.value = "";
                  }}
                />
              </label>
              {videoFile ? (
                <span className="file-chip">
                  {videoFile.name} · {(videoFile.size / (1024 * 1024)).toFixed(1)} MB
                </span>
              ) : null}
            </div>
            {recordError ? (
              <p className="inline-error" role="alert">
                {recordError}
              </p>
            ) : null}
          </section>

          <section className="panel capture-card">
            <div className="section-head compact">
              <div>
                <p className="eyebrow">
                  <span className="eyebrow-dot" aria-hidden="true" />
                  2 · Sensors &amp; analyze
                </p>
                <h2>Live location context</h2>
              </div>
            </div>

            <div className="sensor-row" aria-live="polite">
              <span
                className={`sensor-badge ${
                  gpsReady ? "is-ok" : sensors.gpsStatus === "locating" ? "is-pending" : "is-off"
                }`}
              >
                <span className="sensor-dot" aria-hidden="true" />
                {sensors.gpsStatus === "locating" && "GPS: locating…"}
                {sensors.gpsStatus === "ready" &&
                  sensors.lat !== null &&
                  sensors.lng !== null &&
                  `GPS: ${sensors.lat.toFixed(5)}, ${sensors.lng.toFixed(5)}`}
                {sensors.gpsStatus === "denied" && "GPS: permission denied"}
                {sensors.gpsStatus === "unavailable" && "GPS: unavailable"}
              </span>
              {sensors.altitude !== null ? (
                <span className="sensor-badge is-ok">
                  <span className="sensor-dot" aria-hidden="true" />
                  Alt: {Math.round(sensors.altitude)} m
                </span>
              ) : null}
              <span
                className={`sensor-badge ${
                  compassReady
                    ? "is-ok"
                    : sensors.headingStatus === "permission" || sensors.headingStatus === "idle"
                      ? "is-pending"
                      : "is-off"
                }`}
              >
                <span className="sensor-dot" aria-hidden="true" />
                {compassReady
                  ? `Heading: ${Math.round(sensors.heading ?? 0)}°`
                  : sensors.headingStatus === "permission"
                    ? "Compass: permission needed"
                    : sensors.headingStatus === "unavailable"
                      ? "Compass: unavailable"
                      : "Compass: waiting…"}
              </span>
              {!compassReady && sensors.headingStatus === "permission" ? (
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => void enableCompass()}
                >
                  Enable compass
                </button>
              ) : null}
            </div>

            <p className="field-hint">
              GPS, altitude, and device heading are captured automatically when available and sent
              with the analysis request to help place outdoor pins.
            </p>

            {analyzeError ? (
              <div className="banner banner-error" role="alert">
                <strong>Analysis failed</strong>
                <span>{analyzeError}</span>
              </div>
            ) : null}

            <div className="analyze-actions">
              <button
                type="button"
                className="btn btn-primary btn-lg"
                onClick={() => void analyzeVideo()}
                disabled={!videoFile || analyzing || recording}
              >
                {analyzing ? <span className="spinner" aria-hidden="true" /> : null}
                {analyzing ? "Analyzing video…" : "Analyze video → AI Wiki draft"}
              </button>
              {analyzing ? (
                <span className="field-hint">
                  Uploading the video, probing metadata, and drafting highlights…
                </span>
              ) : (
                <span className="field-hint">
                  POST /api/video/analyze — Gemini when configured, structured fallback otherwise.
                </span>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
