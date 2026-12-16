import { ArrowUpRight, Check, ChevronDown, CircleAlert, Clipboard, CornerDownRight, FileText, GripHorizontal, MapPin, Pencil, Send, Sparkles, X } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { cvLabels, rankLabels, ranks, type CvVariant, type Draft, type Job, type Profile } from "../shared/domain";
import type { Perform } from "./api";
import { CvDownload } from "./cvs";
import { Button } from "./ui";

export function Empty({ title, text, action, kind = "review" }: {
  title: string; text: string; action?: React.ReactNode; kind?: "review" | "apply" | "done";
}) {
  const Icon = kind === "apply" ? Send : kind === "done" ? Check : FileText;
  return <section className="card empty-card">
    <div className="empty-art" aria-hidden="true">
      <div className="empty-back" /><div className="empty-middle" />
      <div className="empty-front"><Icon size={28} strokeWidth={1.6} /><span /><span /></div>
      <Sparkles className="empty-sparkle" size={23} strokeWidth={1.6} />
    </div>
    <h2>{title}</h2><p>{text}</p>{action}
  </section>;
}

function Link({ href, children }: { href: string; children: React.ReactNode }) {
  return <Button variant="outline" size="small" asChild>
    <a href={href} target="_blank" rel="noopener noreferrer">{children}<ArrowUpRight size={15} /></a>
  </Button>;
}

function JobHeading({ job }: { job: Job }) {
  return <div className="job-heading">
    <div className="job-company">{job.company || "Company undisclosed"}</div>
    <h2>{job.position}</h2>
    <div className="job-meta">
      {job.rank && <span className={`rank rank-${job.rank}`}><strong>{job.rank}</strong>{rankLabels[job.rank]}</span>}
      {job.location && <span><MapPin size={15} />{job.location}</span>}
      {job.seniority && <span>{job.seniority}</span>}
    </div>
  </div>;
}

function JobEdit({ job, perform, close }: { job: Job; perform: Perform; close: () => void }) {
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const entries = Object.fromEntries(new FormData(event.currentTarget));
    const list = (value: FormDataEntryValue, separator: RegExp) => String(value).split(separator).map((part) => part.trim()).filter(Boolean);
    if (await perform(`/jobs/${job.id}`, "PATCH", {
      ...entries,
      applicationUrl: entries.applicationUrl || null,
      languages: list(entries.languages, /,/), technologies: list(entries.technologies, /,/),
      advantages: list(entries.advantages, /\r?\n/), disadvantages: list(entries.disadvantages, /\r?\n/),
    })) close();
  }
  const fields = [
    ["company", "Company", job.company], ["position", "Position", job.position], ["location", "Location", job.location],
    ["seniority", "Seniority", job.seniority], ["languages", "Programming languages", job.languages.join(", ")],
    ["technologies", "Technologies", job.technologies.join(", ")], ["url", "Posting URL", job.url],
    ["applicationUrl", "Application URL", job.applicationUrl ?? ""],
  ];
  return <form className="job-edit" onSubmit={submit}>
    <div className="field-grid">
      <label>Rank<select name="rank" aria-label="Rank" defaultValue={job.rank ?? "E"}>{ranks.map((rank) => <option key={rank} value={rank}>{rank} · {rankLabels[rank]}</option>)}</select></label>
      {fields.map(([name, label, value]) => <label key={name}>{label}<input name={name} defaultValue={value} /></label>)}
    </div>
    <label>Summary<textarea name="summary" defaultValue={job.summary} rows={3} required /></label>
    <div className="field-grid">
      <label>Advantages<textarea name="advantages" defaultValue={job.advantages.join("\n")} rows={3} /></label>
      <label>Disadvantages<textarea name="disadvantages" defaultValue={job.disadvantages.join("\n")} rows={3} /></label>
    </div>
    <label>My notes<textarea name="notes" defaultValue={job.notes} rows={3} /></label>
    <div className="button-row"><Button type="submit">Save changes</Button><Button variant="ghost" onClick={close}>Cancel</Button></div>
  </form>;
}

export function ReviewCard({ job, perform, busy }: { job: Job; perform: Perform; busy: boolean }) {
  const [editing, setEditing] = useState(false);
  const [drag, setDrag] = useState(0);
  const start = useRef<number | null>(null);
  const swipe = (decision: string) => void perform(`/jobs/${job.id}/swipe`, "POST", { decision });
  function release(event: PointerEvent<HTMLDivElement>) {
    if (start.current === null) return;
    const distance = event.clientX - start.current;
    start.current = null;
    setDrag(0);
    if (Math.abs(distance) >= 92 && !busy) swipe(distance > 0 ? "to-apply" : "not-interested");
  }
  return <article className="card job-card" style={drag ? { transform: `translateX(${drag * 0.3}px) rotate(${drag / 65}deg)` } : undefined}>
    <div className="card-top">
      <div className="drag-handle" title="Drag left to pass or right to apply" aria-hidden="true"
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0 || busy || editing) return;
          start.current = event.clientX;
          event.currentTarget.setPointerCapture(event.pointerId);
        }} onPointerMove={(event) => start.current !== null && setDrag(Math.max(-150, Math.min(150, event.clientX - start.current)))}
        onPointerUp={release} onPointerCancel={() => { start.current = null; setDrag(0); }}>
        <GripHorizontal size={22} />
      </div>
      <Button variant="ghost" size="small" onClick={() => setEditing(!editing)}><Pencil size={15} />{editing ? "Close editor" : "Edit job"}</Button>
    </div>
    <JobHeading job={job} />
    {editing ? <JobEdit job={job} perform={perform} close={() => setEditing(false)} /> : <>
      <details className="job-details">
        <summary>Posting details <ChevronDown size={16} /></summary>
        <div className="details-content">
          <dl><dt>Languages</dt><dd>{job.languages.join(", ") || "Undisclosed"}</dd>
            <dt>Technologies</dt><dd>{job.technologies.join(", ") || "Undisclosed"}</dd>
            {job.notes && <><dt>My notes</dt><dd>{job.notes}</dd></>}</dl>
          <Link href={job.url}>View Jobs.cz posting</Link>
        </div>
      </details>
      <div className="summary">
        <h3><Sparkles size={16} /> AI summary</h3>
        <p>{job.summary}</p>
        <div className="field-grid">
          <div><h4>Advantages</h4>{job.advantages.length ? <ul>{job.advantages.map((value, index) => <li key={index}>{value}</li>)}</ul> : <p>None identified.</p>}</div>
          <div><h4>Disadvantages</h4>{job.disadvantages.length ? <ul>{job.disadvantages.map((value, index) => <li key={index}>{value}</li>)}</ul> : <p>None identified.</p>}</div>
        </div>
      </div>
      <div className="decision-row">
        <Button variant="outline" disabled={busy} onClick={() => swipe("not-interested")}><X size={20} /> Not interested</Button>
        <Button disabled={busy} onClick={() => swipe("to-apply")}><Check size={20} /> To apply</Button>
      </div>
    </>}
  </article>;
}

function Copy({ value, label = "Copy" }: { value: string; label?: string }) {
  const [state, setState] = useState(label);
  async function copy() {
    try { await navigator.clipboard.writeText(value); setState("Copied"); }
    catch { setState("Select text to copy"); }
  }
  return <Button variant="outline" size="small" disabled={!value} onClick={() => void copy()}><Clipboard size={14} />{state}</Button>;
}

export function ApplicationCard({ job, draft, profile, availableCvs, perform, busy }: {
  job: Job; draft?: Draft; profile?: Profile; availableCvs: CvVariant[]; perform: Perform; busy: boolean;
}) {
  const [letter, setLetter] = useState<string>();
  const [questions, setQuestions] = useState<string>();
  const cover = letter ?? draft?.coverLetter ?? "";
  const screening = questions ?? draft?.questions ?? "";
  const drafting = draft?.status === "queued" || draft?.status === "working";
  const cvVariant = draft?.cvVariant;
  const path = `/jobs/${job.id}/draft`;
  const requestedCv = useRef(false);
  useEffect(() => {
    if (draft?.status === "ready" && !cvVariant && !busy && !requestedCv.current) {
      // Drafts saved before CV support get a recommendation when they are first opened.
      requestedCv.current = true;
      void perform(path, "POST", { cvOnly: true });
    }
  }, [busy, cvVariant, draft?.status, path, perform]);
  return <article className="card job-card application-card">
    <JobHeading job={job} />
    <div className="button-row"><Link href={job.applicationUrl ?? job.url}>Open application</Link></div>
    {drafting && <p className="info-line" role="status"><Sparkles size={16} /> {draft.cvOnly ? "Codex is choosing a CV." : "Codex is preparing your draft."}</p>}
    {draft?.status === "error" && <div className="notice" role="alert">
      <span>{draft.error}</span><Button variant="outline" size="small" disabled={busy} onClick={() => void perform(path, "POST")}>
        {draft.cvOnly ? "Retry CV recommendation" : "Retry draft"}
      </Button>
    </div>}
    <section className="application-section" aria-label="Recommended CV">
      <h3>Recommended CV</h3>
      {cvVariant ? <div className="cv-slot cv-recommendation">
        <h4>{cvLabels[cvVariant]}</h4>
        {availableCvs.includes(cvVariant) ? <CvDownload variant={cvVariant} />
          : <p className="cv-state cv-warning"><CircleAlert size={15} /> No PDF uploaded for this version. Upload it in Settings.</p>}
      </div> : draft?.status === "ready"
        ? <Button variant="outline" size="small" disabled={busy} onClick={() => void perform(path, "POST", { cvOnly: true })}>Recommend CV</Button>
        : <p className="muted">{drafting ? "Waiting for Codex to select a version." : "No CV recommendation yet."}</p>}
    </section>
    <section className="application-section">
      <div className="section-title"><h3>Cover letter</h3><Copy value={cover} label="Copy letter" /></div>
      <textarea aria-label="Cover letter draft" value={cover} onChange={(event) => setLetter(event.target.value)} rows={10} placeholder="Your draft will appear here." />
      {letter !== undefined && letter !== draft?.coverLetter && <Button variant="outline" size="small" disabled={busy}
        onClick={async () => { if (await perform(path, "PUT", { coverLetter: cover })) setLetter(undefined); }}>Save draft</Button>}
    </section>
    <section className="application-section">
      <h3>Application fields</h3>
      {profile && Object.keys(profile.fields).length > 0
        ? Object.entries(profile.fields).map(([field, value]) => <div className="copy-field" key={field}>
          <div><strong>{field}</strong><span>{value || "Needs your input"}</span></div><Copy value={value} label={`Copy ${field}`} />
        </div>)
        : <p className="muted">Add your personal details in Settings to copy them here.</p>}
    </section>
    <section className="application-section">
      <label>Employer questions<textarea value={screening} onChange={(event) => setQuestions(event.target.value)} rows={3} placeholder="Paste screening questions from the application." /></label>
      <Button variant="outline" size="small" disabled={busy || drafting || !screening.trim()}
        onClick={async () => {
          if (letter !== undefined && letter !== draft?.coverLetter && !await perform(path, "PUT", { coverLetter: cover })) return;
          if (await perform(path, "POST", { questions: screening })) setLetter(undefined);
        }}><Sparkles size={15} /> Prepare answers</Button>
      {draft?.answers.map((answer, index) => <div className="copy-field" key={index}>
        <div><strong>{answer.question}</strong><span>{answer.answer || "Needs your input"}</span></div><Copy value={answer.answer} />
      </div>)}
      {!!draft?.missing.length && <div className="notice"><div><strong>Needs your review</strong><ul>{draft.missing.map((item, index) => <li key={index}>{item}</li>)}</ul></div></div>}
    </section>
    <div className="decision-row"><Button disabled={busy} onClick={() => void perform(`/jobs/${job.id}/applied`, "POST")}><Check size={18} /> Mark applied</Button></div>
  </article>;
}

export function NeedsDetails({ jobs, perform }: { jobs: Job[]; perform: Perform }) {
  return <section className="card details-queue">
    <h3>Needs details <span>{jobs.length}</span></h3>
    {jobs.map((job) => <details key={job.id}>
      <summary>{job.position}<ChevronDown size={15} /></summary>
      <form onSubmit={async (event) => {
        event.preventDefault();
        const form = event.currentTarget;
        const description = new FormData(form).get("description");
        await perform(`/jobs/${job.id}/details`, "POST", { description });
      }}>
        <Link href={job.url}>Open posting</Link>
        <label>Posting description<textarea name="description" rows={4} maxLength={25_000} required /></label>
        <Button size="small" type="submit"><CornerDownRight size={15} /> Queue for next scan</Button>
      </form>
    </details>)}
  </section>;
}
