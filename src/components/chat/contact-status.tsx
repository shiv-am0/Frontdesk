import { Badge } from "@/components/ui/badge";
import type { ContactSummary } from "@/lib/chat/contracts";

/**
 * Who this person is to us: an enrolled learner (set by staff), someone who
 * signed up through the bot (a lead, per program), or a visitor.
 * Wide screens show every badge; narrow screens show one short label.
 */
export function ContactStatus({ contact }: { contact: ContactSummary }) {
  const { enrollment, leadPrograms } = contact;
  const shortLabel = enrollment ? "Learner" : leadPrograms.length > 0 ? "Signed up" : "Visitor";

  return (
    <>
      <div className="hidden max-w-[55%] flex-wrap justify-end gap-1 sm:flex">
        {enrollment && (
          <Badge variant="secondary" className="max-w-full truncate">
            Enrolled · {enrollment.program} · {enrollment.cohort}
          </Badge>
        )}
        {leadPrograms.map((program) => (
          <Badge key={program} variant="outline" className="max-w-full truncate">
            Signed up · {program}
          </Badge>
        ))}
        {!enrollment && leadPrograms.length === 0 && <Badge variant="outline">Visitor</Badge>}
      </div>
      <Badge variant={enrollment ? "secondary" : "outline"} className="sm:hidden">
        {shortLabel}
      </Badge>
    </>
  );
}
