import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { NextRequest } from "next/server";
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PATCH as adminUserPatch } from "@/app/api/admin/users/[id]/route";
import { GET as adminUsersGet } from "@/app/api/admin/users/route";
import { POST as wikiPost } from "@/app/api/wiki/route";
import { closeDb } from "@/lib/db";
import { createDemoSession } from "@/lib/demo-data";
import { buildPgPoolConfig } from "@/lib/pg";
import { canEditWiki } from "@/lib/rbac";
import { SESSION_COOKIE_NAME, sealSession } from "@/lib/session";
import type { HubRole } from "@/lib/types";
import {
  isAdminEmail,
  listUsers,
  updateUserRoleAndApproval,
  upsertUserOnLogin,
} from "@/lib/users";

const BASE = "http://localhost:3000";
const SECRET = "dual-auth-test-secret-0123456789abcdef0123456789abc";
const ADMIN_EMAIL = "samer.samm12@gmail.com";

type Role = "member" | "editor" | "admin";

function cookieFor(role: Role): string {
  const base = createDemoSession("valleyofthecommons.com");
  const session =
    role === "admin"
      ? { ...base, email: ADMIN_EMAIL, hubRole: "admin" as const }
      : role === "editor"
        ? { ...base, hubRole: "editor" as const }
        : base;
  return `${SESSION_COOKIE_NAME}=${sealSession(session)}`;
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  cookie?: string;
}

function makeRequest(pathname: string, options: RequestOptions = {}): NextRequest {
  const headers = new Headers({ Accept: "application/json" });
  if (options.cookie) headers.set("cookie", options.cookie);
  let body: string | undefined;
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(options.body);
  }
  return new NextRequest(new URL(pathname, BASE), {
    method: options.method ?? "GET",
    headers,
    body,
  });
}

function routeContext(id: string): { params: Promise<{ id: string }> } {
  return { params: Promise.resolve({ id }) };
}

async function seedUser(
  id: string,
  email: string,
  role: HubRole = "member",
): Promise<void> {
  await upsertUserOnLogin({
    id,
    email,
    name: id,
    avatarUrl: null,
    authProvider: "supabase_email",
    defaultRole: role,
  });
}

beforeEach(() => {
  vi.stubEnv("NODE_ENV", "test");
  vi.stubEnv("SESSION_SECRET", SECRET);
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DOMAIN", "valleyofthecommons.com");
  vi.stubEnv("NEXT_PUBLIC_BELFRY_DEMO_MODE", "true");
  vi.stubEnv("ADMIN_EMAILS", ADMIN_EMAIL);
  vi.stubEnv("QDRANT_URL", "http://127.0.0.1:1");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("GROQ_API_KEY", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("offline");
    }),
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-wiki-dualauth-"));
  vi.stubEnv("DATA_DIR", dir);
  closeDb();
});

afterEach(() => {
  closeDb();
  const dir = process.env.DATA_DIR;
  if (dir && dir.includes("hub-wiki-dualauth-")) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("buildPgPoolConfig", () => {
  it("strips sslmode=require so pg rejects no certificates", () => {
    const config = buildPgPoolConfig(
      "postgresql://user:pass@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?sslmode=require",
    );
    expect(config.connectionString).toBe(
      "postgresql://user:pass@aws-0-eu-central-1.pooler.supabase.com:6543/postgres",
    );
    expect(config.connectionString).not.toContain("sslmode");
    expect(config.ssl).toEqual({ rejectUnauthorized: false });
    expect(config.max).toBe(5);

    const client = new Client(config);
    expect(client.ssl).not.toBe(false);
    expect(client.ssl).toMatchObject({ rejectUnauthorized: false });
  });

  it("sets ssl: false when sslmode=disable", () => {
    const config = buildPgPoolConfig(
      "postgresql://user:pass@localhost:5432/postgres?sslmode=disable",
    );
    expect(config.ssl).toBe(false);
    expect(config.connectionString).not.toContain("sslmode");
    expect(new Client(config).ssl).toBe(false);
  });
});

describe("ADMIN_EMAILS login promotion", () => {
  it("auto-promotes admin emails to admin/approved on login", async () => {
    expect(isAdminEmail("Samer.Samm12@Gmail.com")).toBe(true);
    expect(isAdminEmail("not-an-admin@example.com")).toBe(false);

    const admin = await upsertUserOnLogin({
      id: "supabase-admin-user",
      email: "Samer.Samm12@Gmail.com",
      name: "Samer",
      avatarUrl: null,
      authProvider: "supabase_google",
      defaultRole: "member",
    });

    expect(admin.email).toBe(ADMIN_EMAIL);
    expect(admin.role).toBe("admin");
    expect(admin.approved).toBe(true);

    // Re-login keeps the admin role and approval.
    const adminAgain = await upsertUserOnLogin({
      id: "supabase-admin-user",
      email: ADMIN_EMAIL,
      name: "Samer",
      avatarUrl: null,
      authProvider: "supabase_google",
      defaultRole: "member",
    });
    expect(adminAgain.role).toBe("admin");
    expect(adminAgain.approved).toBe(true);
  });

  it("auto-approves new non-admin signups as editors with edit access", async () => {
    const newUser = await upsertUserOnLogin({
      id: "supabase-new-user",
      email: "visitor@example.com",
      name: "Visitor",
      avatarUrl: null,
      authProvider: "supabase_email",
    });

    expect(newUser.role).toBe("editor");
    expect(newUser.approved).toBe(true);
    expect(canEditWiki(newUser.role)).toBe(true);
  });

  it("respects explicit default roles and preserves role/approval on later logins", async () => {
    const member = await upsertUserOnLogin({
      id: "supabase-member-user",
      email: "member@example.com",
      name: "Member",
      avatarUrl: null,
      authProvider: "supabase_email",
      defaultRole: "member",
    });

    expect(member.role).toBe("member");
    expect(member.approved).toBe(true);
    expect(canEditWiki(member.role)).toBe(false);

    // Re-login keeps an explicitly assigned member role.
    const memberAgain = await upsertUserOnLogin({
      id: "supabase-member-user",
      email: "member@example.com",
      name: "Member",
      avatarUrl: null,
      authProvider: "supabase_email",
    });
    expect(memberAgain.role).toBe("member");
    expect(memberAgain.approved).toBe(true);

    // Admin changes to role and approval stick across subsequent logins.
    await updateUserRoleAndApproval("supabase-member-user", {
      role: "editor",
      approved: false,
    });
    const preserved = await upsertUserOnLogin({
      id: "supabase-member-user",
      email: "member@example.com",
      name: "Member",
      avatarUrl: null,
      authProvider: "supabase_email",
    });
    expect(preserved.role).toBe("editor");
    expect(preserved.approved).toBe(false);
  });
});

describe("Admin Users API RBAC", () => {
  it("returns 401 unauth, 403 member/editor, and 200 admin for GET /api/admin/users", async () => {
    await seedUser("user-member", "member@example.com");

    const unauth = await adminUsersGet(makeRequest("/api/admin/users"));
    expect(unauth.status).toBe(401);
    expect((await unauth.json()).error).toBe("unauthenticated");

    const member = await adminUsersGet(
      makeRequest("/api/admin/users", { cookie: cookieFor("member") }),
    );
    expect(member.status).toBe(403);
    expect((await member.json()).error).toBe("forbidden");

    const editor = await adminUsersGet(
      makeRequest("/api/admin/users", { cookie: cookieFor("editor") }),
    );
    expect(editor.status).toBe(403);

    const admin = await adminUsersGet(
      makeRequest("/api/admin/users", { cookie: cookieFor("admin") }),
    );
    expect(admin.status).toBe(200);
    const body = (await admin.json()) as {
      users: Array<{ id: string; email: string | null; role: string }>;
    };
    expect(body.users.some((user) => user.email === ADMIN_EMAIL)).toBe(true);
    expect(body.users.some((user) => user.email === "member@example.com")).toBe(true);
  });

  it("allows admins to approve and change roles while preventing self-demotion", async () => {
    await seedUser("user-member", "member@example.com");
    const adminCookie = cookieFor("admin");

    const unauthPatch = await adminUserPatch(
      makeRequest("/api/admin/users/user-member", {
        method: "PATCH",
        body: { approved: true },
      }),
      routeContext("user-member"),
    );
    expect(unauthPatch.status).toBe(401);

    const memberPatch = await adminUserPatch(
      makeRequest("/api/admin/users/user-member", {
        method: "PATCH",
        body: { approved: true },
        cookie: cookieFor("member"),
      }),
      routeContext("user-member"),
    );
    expect(memberPatch.status).toBe(403);

    const editorPatch = await adminUserPatch(
      makeRequest("/api/admin/users/user-member", {
        method: "PATCH",
        body: { approved: true },
        cookie: cookieFor("editor"),
      }),
      routeContext("user-member"),
    );
    expect(editorPatch.status).toBe(403);

    // Approve and promote a regular member.
    const approved = await adminUserPatch(
      makeRequest("/api/admin/users/user-member", {
        method: "PATCH",
        body: { approved: true, role: "editor" },
        cookie: adminCookie,
      }),
      routeContext("user-member"),
    );
    expect(approved.status).toBe(200);
    const approvedBody = (await approved.json()) as {
      user: { id: string; role: string; approved: boolean };
    };
    expect(approvedBody.user).toMatchObject({
      id: "user-member",
      role: "editor",
      approved: true,
    });

    // Reject invalid patches.
    const invalidRole = await adminUserPatch(
      makeRequest("/api/admin/users/user-member", {
        method: "PATCH",
        body: { role: "superuser" },
        cookie: adminCookie,
      }),
      routeContext("user-member"),
    );
    expect(invalidRole.status).toBe(400);

    // The admin's own hub_users row is created by the request session.
    const adminRow = (await listUsers()).find((user) => user.email === ADMIN_EMAIL);
    expect(adminRow).toBeTruthy();

    const selfDemote = await adminUserPatch(
      makeRequest(`/api/admin/users/${adminRow!.id}`, {
        method: "PATCH",
        body: { role: "member" },
        cookie: adminCookie,
      }),
      routeContext(adminRow!.id),
    );
    expect(selfDemote.status).toBe(400);
    expect((await selfDemote.json()).error).toBe("cannot_demote_self");

    const selfRevoke = await adminUserPatch(
      makeRequest(`/api/admin/users/${adminRow!.id}`, {
        method: "PATCH",
        body: { approved: false },
        cookie: adminCookie,
      }),
      routeContext(adminRow!.id),
    );
    expect(selfRevoke.status).toBe(400);
    expect((await selfRevoke.json()).error).toBe("cannot_revoke_self");
  });
});

describe("Write endpoint RBAC with view-only members", () => {
  const postBody = (title: string) => ({
    title,
    summary: "A test post created through the dual-auth RBAC suite.",
    markdownBody: "Body content for the test post.",
    categoryId: "cat-venue-location",
    roomId: "commons-hub",
    entryType: "post",
  });

  it("returns 401 unauth and 403 for members on POST /api/wiki, while editor/admin succeed", async () => {
    const unauth = await wikiPost(
      makeRequest("/api/wiki", {
        method: "POST",
        body: postBody("Unauth post"),
      }),
    );
    expect(unauth.status).toBe(401);

    const member = await wikiPost(
      makeRequest("/api/wiki", {
        method: "POST",
        body: postBody("Member post"),
        cookie: cookieFor("member"),
      }),
    );
    expect(member.status).toBe(403);
    const memberBody = (await member.json()) as { error: string; message: string };
    expect(memberBody.error).toBe("forbidden");
    expect(memberBody.message).toMatch(/view-only/i);

    const editor = await wikiPost(
      makeRequest("/api/wiki", {
        method: "POST",
        body: postBody("Editor post"),
        cookie: cookieFor("editor"),
      }),
    );
    expect(editor.status).toBe(201);
    expect(((await editor.json()) as { page: { slug: string } }).page.slug).toBe(
      "editor-post",
    );

    const admin = await wikiPost(
      makeRequest("/api/wiki", {
        method: "POST",
        body: postBody("Admin post"),
        cookie: cookieFor("admin"),
      }),
    );
    expect(admin.status).toBe(201);
    expect(((await admin.json()) as { page: { slug: string } }).page.slug).toBe(
      "admin-post",
    );
  });
});
