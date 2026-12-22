import { redirect } from "next/navigation";

/** The wiki uses a unified Post/Sub-post model — the old feed silo redirects home. */
export default function FeedPage() {
  redirect("/");
}
