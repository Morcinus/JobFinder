import { ArrowUpRight, CircleCheck, CircleX, Clock3 } from "lucide-react";
import { applicationStatuses, applicationStatusLabels, type ApplicationStatus, type Dashboard } from "../shared/domain";
import type { Perform } from "./api";
import { Button } from "./ui";

const icons = { active: CircleCheck, "waiting-for-reply": Clock3, declined: CircleX };
const emptyMessages: Record<ApplicationStatus, string> = {
  active: "No applications in the interview process.",
  "waiting-for-reply": "No applications waiting for a reply.",
  declined: "No declined applications.",
};

export function SentApplications({ groups, timezone, perform, busy }: {
  groups: Dashboard["sentApplications"];
  timezone: string;
  perform: Perform;
  busy: boolean;
}) {
  const date = new Intl.DateTimeFormat("en", { dateStyle: "medium", timeZone: timezone });
  return <div className="application-history">
    {applicationStatuses.map((status) => {
      const Icon = icons[status];
      return <section className="card history-group" key={status} aria-labelledby={`history-${status}`}>
        <div className="section-title history-heading">
          <h2 id={`history-${status}`}><Icon size={18} /> {applicationStatusLabels[status]}</h2>
          <span className="pill">{groups[status].length}</span>
        </div>
        {groups[status].length === 0 ? <p className="muted history-empty">{emptyMessages[status]}</p>
          : <ul>
            {groups[status].map((job) => {
              const sent = Date.parse(job.appliedAt ?? "");
              return <li className="history-row" key={job.id}>
                <div className="history-info">
                  <h3>{job.position}</h3>
                  <p>{job.company || "Company undisclosed"} · {Number.isFinite(sent)
                    ? <time dateTime={job.appliedAt}>Sent {date.format(sent)}</time>
                    : "Sent date unavailable"}</p>
                </div>
                <div className="history-controls">
                  <Button variant="outline" size="small" asChild><a href={job.url} target="_blank" rel="noopener noreferrer">
                    View posting <ArrowUpRight size={14} />
                  </a></Button>
                  <select value={status} disabled={busy} aria-label={`Status for ${job.position} at ${job.company || "undisclosed company"}`}
                    onChange={(event) => void perform(`/jobs/${job.id}/application-status`, "PUT", { status: event.target.value })}>
                    {applicationStatuses.map((option) => <option key={option} value={option}
                      disabled={option === "waiting-for-reply" && !job.canWaitForReply}>{applicationStatusLabels[option]}</option>)}
                  </select>
                </div>
              </li>;
            })}
          </ul>}
      </section>;
    })}
  </div>;
}
