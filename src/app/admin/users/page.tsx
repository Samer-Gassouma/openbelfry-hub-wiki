import type { Metadata } from "next";

import { AdminUsersClient } from "@/components/AdminUsersClient";

export const metadata: Metadata = {
  title: "User Management",
  description:
    "Approve members and manage roles for the Valley of the Commons Hub Wiki.",
};

export default function AdminUsersPage() {
  return <AdminUsersClient />;
}
