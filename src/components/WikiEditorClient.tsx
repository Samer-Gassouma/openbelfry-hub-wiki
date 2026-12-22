"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { Loader2, Lock, Paperclip, Plus, X } from "lucide-react";

import type { Room, WikiPage } from "@/lib/db";
import {
  CATEGORY_OPTIONS,
  categoryLabel,
  type UploadResponse,
} from "@/lib/hub-constants";
import type { HubRole } from "@/lib/types";

import { Markdown } from "./Markdown";
import { useToast } from "./Toast";
import { Button } from "./ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "./ui/card";
import { Input } from "./ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Textarea } from "./ui/textarea";
import { notifySessionChange, useHubSession } from "./useHubSession";

interface WikiEditorClientProps {
  mode: "create" | "edit";
  rooms: Room[];
  page?: WikiPage;
}

const ACCESS_OPTIONS: Array<{ value: HubRole; label: string }> = [
  { value: "viewer", label: "Open to all" },
  { value: "member", label: "Members" },
  { value: "host", label: "Host approval" },
  { value: "admin", label: "Admins" },
];

const NO_ROOM = "__none__";

function SignInGate({ demoEnabled }: { demoEnabled: boolean }) {
  const router = useRouter();
  const [demoPending, setDemoPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function startDemo() {
    if (demoPending) return;
    setDemoPending(true);
    setError(null);
    try {
      const response = await fetch("/api/auth/demo", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ role: "member" }),
      });
      const data = (await response.json().catch(() => null)) as
        | { message?: string }
        | null;
      if (!response.ok) {
        setError(data?.message || "Demo session is not available.");
        return;
      }
      notifySessionChange();
      router.refresh();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setDemoPending(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl">
      <Card className="mx-auto max-w-lg gap-4 py-0">
        <CardHeader className="px-6 pt-6 text-center">
          <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-secondary">
            <Lock className="size-5 text-muted-foreground" aria-hidden="true" />
          </div>
          <CardTitle className="mt-1 text-lg">Members can edit the wiki</CardTitle>
          <CardDescription>
            Sign in with a Belfry member account to create and edit wiki pages.
          </CardDescription>
        </CardHeader>
        <CardContent className="px-6 pb-6">
          <Button asChild className="w-full">
            <a href="/api/auth/login">Sign in with Belfry</a>
          </Button>
          {demoEnabled ? (
            <>
              <p className="mt-3 text-center text-xs text-muted-foreground">
                Or try a local demo account.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2 w-full"
                onClick={() => void startDemo()}
                disabled={demoPending}
              >
                {demoPending ? "Starting demo…" : "Continue as demo Member"}
              </Button>
            </>
          ) : null}
          {error ? (
            <p className="mt-3 text-center text-xs text-destructive" role="alert">
              {error}
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

export function WikiEditorClient({ mode, rooms, page }: WikiEditorClientProps) {
  const router = useRouter();
  const { session, loading } = useHubSession();
  const { toast } = useToast();

  const [title, setTitle] = useState(page?.title ?? "");
  const [summary, setSummary] = useState(page?.summary ?? "");
  const [category, setCategory] = useState(page?.category ?? "guide");
  const [roomId, setRoomId] = useState(page?.roomId ?? NO_ROOM);
  const [requiredRole, setRequiredRole] = useState<HubRole>(
    page?.requiredRole ?? "viewer",
  );
  const [stewardContact, setStewardContact] = useState(page?.stewardContact ?? "");
  const [rules, setRules] = useState<string[]>(page?.rules ?? []);
  const [body, setBody] = useState(page?.markdownBody ?? "");
  const [bodyTab, setBodyTab] = useState("write");

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const categoryOptions = useMemo(() => {
    if (CATEGORY_OPTIONS.some((option) => option.value === category)) {
      return CATEGORY_OPTIONS;
    }
    return [...CATEGORY_OPTIONS, { value: category, label: categoryLabel(category) }];
  }, [category]);

  if (loading && !session) {
    return (
      <div className="mx-auto max-w-3xl">
        <div className="rounded-lg border border-border bg-[var(--sidebar)] p-6 text-center text-sm text-muted-foreground">
          Checking permissions…
        </div>
      </div>
    );
  }

  if (!session?.canEdit) {
    return <SignInGate demoEnabled={Boolean(session?.demoEnabled)} />;
  }

  function updateRule(index: number, value: string) {
    setRules((previous) =>
      previous.map((rule, current) => (current === index ? value : rule)),
    );
  }

  function removeRule(index: number) {
    setRules((previous) => previous.filter((_, current) => current !== index));
  }

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const response = await fetch("/api/uploads", {
        method: "POST",
        body: formData,
      });
      const data = (await response.json().catch(() => null)) as
        | (UploadResponse & { message?: string })
        | null;
      if (!response.ok || !data?.url) {
        throw new Error(data?.message || "Upload failed.");
      }
      const isImage =
        data.mimeType.startsWith("image/") ||
        /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(data.filename);
      const label = file.name.replace(/[[\]()]/g, "").trim() || data.filename;
      const snippet = isImage
        ? `![${label}](${data.url})`
        : `[${label}](${data.url})`;
      setBody((previous) => {
        const trimmed = previous.replace(/\s+$/, "");
        return `${trimmed}${trimmed ? "\n\n" : ""}${snippet}\n`;
      });
      setBodyTab("write");
      toast("Attachment uploaded", {
        description: file.name,
        variant: "success",
      });
    } catch (caught) {
      setUploadError(
        caught instanceof Error ? caught.message : "Could not upload the file.",
      );
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setError(null);

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      setError("A title is required.");
      return;
    }

    setSaving(true);
    const payload = {
      title: trimmedTitle,
      summary: summary.trim(),
      category,
      roomId: roomId === NO_ROOM ? null : roomId,
      requiredRole,
      stewardContact: stewardContact.trim(),
      rules: rules.map((rule) => rule.trim()).filter(Boolean),
      markdownBody: body,
      status: "published",
    };

    const url =
      mode === "edit" && page
        ? `/api/wiki/${encodeURIComponent(page.slug)}`
        : "/api/wiki";
    const method = mode === "edit" ? "PATCH" : "POST";

    try {
      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await response.json().catch(() => null)) as
        | { page?: { slug?: string }; message?: string }
        | null;
      if (!response.ok) {
        setError(data?.message || "Could not save the page.");
        setSaving(false);
        return;
      }
      const savedSlug = data?.page?.slug || page?.slug;
      toast(mode === "edit" ? "Changes saved" : "Page published", {
        description: trimmedTitle,
        variant: "success",
      });
      if (savedSlug) {
        router.push(`/wiki/${savedSlug}`);
        router.refresh();
      } else {
        router.push("/");
        router.refresh();
      }
    } catch {
      setError("Could not reach the server.");
      setSaving(false);
    }
  }

  const cancelHref = mode === "edit" && page ? `/wiki/${page.slug}` : "/";

  return (
    <div className="mx-auto max-w-3xl">
      <header className="mb-6 border-b border-border pb-4">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          {mode === "edit" ? "Edit page" : "New page"}
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight text-foreground">
          {mode === "edit" ? `Edit ${page?.title ?? "page"}` : "Create a wiki page"}
        </h1>
      </header>

      <form onSubmit={(event) => void handleSubmit(event)} className="space-y-6">
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="page-title" className="text-sm font-medium text-foreground">
              Title
            </label>
            <Input
              id="page-title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Page title"
              required
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="page-summary"
              className="text-sm font-medium text-foreground"
            >
              Summary
            </label>
            <Textarea
              id="page-summary"
              value={summary}
              onChange={(event) => setSummary(event.target.value)}
              placeholder="One or two sentences shown in the directory and search results."
              rows={2}
              className="min-h-[60px]"
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="page-category"
              className="text-sm font-medium text-foreground"
            >
              Category
            </label>
            <Select value={category} onValueChange={setCategory}>
              <SelectTrigger id="page-category" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {categoryOptions.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="page-space"
              className="text-sm font-medium text-foreground"
            >
              Space / room
            </label>
            <Select value={roomId} onValueChange={setRoomId}>
              <SelectTrigger id="page-space" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_ROOM}>No specific space</SelectItem>
                {rooms.map((room) => (
                  <SelectItem key={room.id} value={room.id}>
                    {room.name}
                    {room.zoneType === "outdoor" ? " (outdoor)" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="page-access"
              className="text-sm font-medium text-foreground"
            >
              Access role
            </label>
            <Select
              value={requiredRole}
              onValueChange={(value) => setRequiredRole(value as HubRole)}
            >
              <SelectTrigger id="page-access" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ACCESS_OPTIONS.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="page-steward"
              className="text-sm font-medium text-foreground"
            >
              Steward
            </label>
            <Input
              id="page-steward"
              value={stewardContact}
              onChange={(event) => setStewardContact(event.target.value)}
              placeholder="@hub-hosts"
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-sm font-medium text-foreground">
              Rules &amp; key points
            </label>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRules((previous) => [...previous, ""])}
            >
              <Plus />
              Add rule
            </Button>
          </div>
          {rules.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No rules added yet. Add short, actionable points for visitors.
            </p>
          ) : (
            <div className="space-y-2">
              {rules.map((rule, index) => (
                <div key={index} className="flex items-center gap-2">
                  <Input
                    value={rule}
                    onChange={(event) => updateRule(index, event.target.value)}
                    placeholder={`Rule ${index + 1}`}
                    aria-label={`Rule ${index + 1}`}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => removeRule(index)}
                    aria-label={`Remove rule ${index + 1}`}
                  >
                    <X />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-sm font-medium text-foreground">Body</label>
            <div>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*,.glb"
                className="hidden"
                onChange={(event) => void handleFileChange(event)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
              >
                {uploading ? (
                  <Loader2 className="animate-spin" />
                ) : (
                  <Paperclip />
                )}
                {uploading ? "Uploading…" : "Attach photo / file"}
              </Button>
            </div>
          </div>
          {uploadError ? (
            <p className="text-sm text-destructive" role="alert">
              {uploadError}
            </p>
          ) : null}

          <Tabs value={bodyTab} onValueChange={setBodyTab}>
            <TabsList>
              <TabsTrigger value="write">Write</TabsTrigger>
              <TabsTrigger value="preview">Preview</TabsTrigger>
            </TabsList>
            <TabsContent value="write">
              <Textarea
                value={body}
                onChange={(event) => setBody(event.target.value)}
                placeholder="Write your page in Markdown. Use ## for sections and ### for subsections."
                className="min-h-[360px] font-mono text-sm leading-relaxed"
                aria-label="Page body in Markdown"
              />
            </TabsContent>
            <TabsContent value="preview">
              <div className="min-h-[360px] rounded-md border border-border bg-background p-4">
                {body.trim() ? (
                  <Markdown source={body} />
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Nothing to preview yet.
                  </p>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </div>

        {error ? (
          <div
            className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive"
            role="alert"
          >
            {error}
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2 border-t border-border pt-4">
          <Button asChild variant="outline">
            <Link href={cancelHref}>Cancel</Link>
          </Button>
          <Button type="submit" disabled={saving}>
            {saving ? <Loader2 className="animate-spin" /> : null}
            {saving
              ? "Saving…"
              : mode === "edit"
                ? "Save changes"
                : "Publish page"}
          </Button>
        </div>
      </form>
    </div>
  );
}
