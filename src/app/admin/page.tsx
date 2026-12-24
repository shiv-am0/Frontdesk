import { redirect } from "next/navigation";

/** /admin has no page of its own: leads are the default view. */
export default function AdminIndexPage() {
  redirect("/admin/leads");
}
