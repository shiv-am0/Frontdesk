import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import type { ContactSummary } from "@/lib/chat/contracts";
import { contactInitials } from "./format";

export function ContactAvatar({
  contact,
  size = "default",
}: {
  contact: ContactSummary;
  size?: "default" | "sm" | "lg";
}) {
  return (
    <Avatar size={size}>
      <AvatarFallback>{contactInitials(contact)}</AvatarFallback>
    </Avatar>
  );
}
