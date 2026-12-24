import Link from "next/link";
import { connection } from "next/server";
import type { ReactNode } from "react";

import { formatPhone } from "@/components/chat/format";
import { formatCost } from "@/components/chat/decision-format";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getDb } from "@/db";
import type { UsageGroup, UsageTotals } from "@/lib/admin/contracts";
import { getUsageReport } from "@/server/admin/usage";

const count = new Intl.NumberFormat("en-US");

/** Server component: reads the database on every request, so it must sit inside <Suspense>. */
export async function UsageReport() {
  await connection();
  const report = await getUsageReport(getDb());
  const maxDayCost = Math.max(...report.byDay.map((d) => d.costUsd), 0);

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        {report.windows.map((w) => (
          <TotalsCard key={w.label} label={w.label} totals={w.totals} />
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Block title="By step" hint="understand = reading the message, reply = writing the answer">
          <GroupTable rows={report.byPurpose} keyLabel="Step" />
        </Block>
        <Block title="By model">
          <GroupTable rows={report.byModel} keyLabel="Model" />
        </Block>
      </div>

      <Block title="By bot action" hint="what the turn ended up doing; fallback turns cost nothing when no LLM call was made">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Action</TableHead>
              <TableHead className="text-right">Turns</TableHead>
              <TableHead className="text-right">Cost</TableHead>
              <TableHead className="text-right">Avg per turn</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.byAction.map((row) => (
              <TableRow key={row.action}>
                <TableCell className="font-mono text-xs">{row.action}</TableCell>
                <TableCell className="text-right">{count.format(row.turns)}</TableCell>
                <TableCell className="text-right">{formatCost(row.costUsd)}</TableCell>
                <TableCell className="text-right">{formatCost(row.avgCostUsd)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Block>

      <div className="grid gap-6 lg:grid-cols-2">
        <Block title="Last 14 days (IST)">
          <ul className="space-y-1 text-sm">
            {report.byDay.map((d) => (
              <li key={d.day} className="grid grid-cols-[5.5rem_1fr_4.5rem_4rem] items-center gap-2">
                <span className="text-muted-foreground">{d.day.slice(5)}</span>
                <span className="h-2 rounded-full bg-muted">
                  <span
                    className="block h-2 rounded-full bg-primary"
                    style={{ width: `${maxDayCost > 0 ? (d.costUsd / maxDayCost) * 100 : 0}%` }}
                  />
                </span>
                <span className="text-right">{formatCost(d.costUsd)}</span>
                <span className="text-right text-xs text-muted-foreground">{count.format(d.turns)} turns</span>
              </li>
            ))}
          </ul>
        </Block>
        <Block title="Most expensive chats">
          {report.topChats.length === 0 ? (
            <p className="text-sm text-muted-foreground">No LLM calls yet.</p>
          ) : (
            <Table>
              <TableBody>
                {report.topChats.map((chat) => (
                  <TableRow key={chat.conversationId}>
                    <TableCell>
                      <Link className="font-medium underline-offset-4 hover:underline" href={`/chat/${chat.conversationId}`}>
                        {chat.fullName ?? formatPhone(chat.phone)}
                      </Link>
                    </TableCell>
                    <TableCell className="text-right text-muted-foreground">{count.format(chat.turns)} turns</TableCell>
                    <TableCell className="text-right">{formatCost(chat.costUsd)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Block>
      </div>
    </div>
  );
}

function TotalsCard({ label, totals }: { label: string; totals: UsageTotals }) {
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold">{formatCost(totals.costUsd)}</p>
      <dl className="mt-1 grid grid-cols-2 gap-x-2 text-xs text-muted-foreground">
        <dt>Turns</dt>
        <dd className="text-right">{count.format(totals.turns)}</dd>
        <dt>Avg per turn</dt>
        <dd className="text-right">{formatCost(totals.avgCostPerTurnUsd)}</dd>
        <dt>LLM calls</dt>
        <dd className="text-right">
          {count.format(totals.calls)}
          {totals.failedCalls > 0 && <span className="text-destructive"> ({totals.failedCalls} failed)</span>}
        </dd>
        <dt>Tokens in / out</dt>
        <dd className="text-right">
          {count.format(totals.promptTokens)} / {count.format(totals.completionTokens)}
        </dd>
      </dl>
    </div>
  );
}

function GroupTable({ rows, keyLabel }: { rows: UsageGroup[]; keyLabel: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No LLM calls yet.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>{keyLabel}</TableHead>
          <TableHead className="text-right">Calls</TableHead>
          <TableHead className="text-right">Tokens</TableHead>
          <TableHead className="text-right">Cost</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.key}>
            <TableCell className="max-w-56 truncate font-mono text-xs" title={row.key}>
              {row.key}
            </TableCell>
            <TableCell className="text-right">{count.format(row.calls)}</TableCell>
            <TableCell className="text-right">{count.format(row.tokens)}</TableCell>
            <TableCell className="text-right">{formatCost(row.costUsd)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Block({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </div>
      {children}
    </section>
  );
}
