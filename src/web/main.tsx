import { BriefcaseBusiness, CalendarDays, CheckCheck, ChevronDown, CircleAlert, ClipboardList, Clock3, Compass, Layers3, LoaderCircle, ScanLine, Send, Settings2, Target } from "lucide-react";
import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { budgets, scanRunning, type Budget, type Dashboard, type Preferences } from "../shared/domain";
import { api } from "./api";
import { SentApplications } from "./applications";
import { ApplicationCard, Empty, NeedsDetails, ReviewCard } from "./jobs";
import { Settings } from "./settings";
import { Button, Progress } from "./ui";
import "./style.css";

type View = "today" | "review" | "apply" | "applications" | "settings";
const views = [
  { id: "today", title: "Today", icon: CalendarDays },
  { id: "review", title: "Job Tinder", icon: Layers3 },
  { id: "apply", title: "Job Applying", icon: Send },
  { id: "applications", title: "Applications", icon: ClipboardList },
  { id: "settings", title: "Settings", icon: Settings2 },
] as const;

function App() {
  const [dashboard, setDashboard] = useState<Dashboard>();
  const [profile, setProfile] = useState<Preferences["profile"]>();
  const [view, setView] = useState<View>("today");
  const [budget, setBudget] = useState<Budget>(25);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const revision = useRef(0);
  const changing = useRef(false);
  const fetchDashboard = useCallback(async () => {
    const version = revision.current;
    try {
      const state = await api<Dashboard>("/dashboard");
      if (version === revision.current && !changing.current) setDashboard(state);
    } catch (failure) {
      if (version === revision.current && !changing.current) setError((failure as Error).message);
    }
  }, []);
  function refresh(state?: Dashboard) {
    if (state) setDashboard(state);
    else void fetchDashboard();
  }
  useEffect(() => {
    void fetchDashboard();
    const interval = setInterval(() => void fetchDashboard(), 1000);
    return () => clearInterval(interval);
  }, [fetchDashboard]);
  useEffect(() => {
    if (view === "settings" || view === "applications") return;
    void api<Preferences>("/preferences").then((value) => setProfile(value.profile)).catch(() => {});
  }, [view]);

  async function perform(url: string, method: string, body?: unknown) {
    if (changing.current) return false;
    changing.current = true;
    revision.current++;
    setBusy(true);
    setError("");
    try {
      refresh(await api<Dashboard>(url, method, body));
      return true;
    } catch (failure) { setError((failure as Error).message); return false; }
    finally { changing.current = false; setBusy(false); }
  }
  const startScan = () => void perform("/scans", "POST", { budget });
  const isScanning = dashboard ? scanRunning(dashboard.scan) : false;
  const scan = dashboard?.scan;
  const settings = dashboard?.settings;
  const today = dashboard?.today;
  const applicationsRemaining = today && settings ? settings.dailyApplications - today.applied : 0;
  const applyRemaining = applicationsRemaining > 0;
  const swipeRemaining = !!(today && settings && today.swiped < settings.dailySwipes);
  const applications = dashboard?.applications ?? [];
  const readyApplication = applications.find(({ draft }) => draft?.status === "ready" || draft?.status === "error");
  const application = readyApplication ?? applications[0];
  const review = dashboard?.review[0];
  const mode = view !== "today" ? view
    : applyRemaining && applications.length >= applicationsRemaining ? "apply"
    : swipeRemaining || applyRemaining ? "review" : "done";
  const date = new Intl.DateTimeFormat("en", {
    weekday: "long", month: "long", day: "numeric", timeZone: settings?.timezone,
  }).format(new Date());
  const title = view === "today" ? "Today’s job search" : views.find((item) => item.id === view)?.title;

  return <>
    <header className="site-header">
      <div className="shell header-inner">
        <button className="brand" onClick={() => setView("today")}><span className="brand-icon"><Compass size={23} strokeWidth={2} /></span>JobFinder<span className="brand-dot">.</span></button>
        <div className="header-controls">
          <div className="header-counts" aria-label="Job totals">
            <span title="Total downloaded postings"><Layers3 size={16} /><strong>{dashboard?.total ?? "–"}</strong> downloaded</span>
            <span title="Total swiped postings"><CheckCheck size={17} /><strong>{dashboard?.swiped ?? "–"}</strong> swiped</span>
            <span title="Applications waiting for a reply"><Clock3 size={16} /><strong>{dashboard?.sentApplications["waiting-for-reply"].length ?? "–"}</strong> waiting for reply</span>
          </div>
          <div className="scan-control">
            <label className="budget-control" title="Classification attempts per scan">
              <span className="sr-only">Classification limit</span><select value={budget} disabled={isScanning}
                onChange={(event) => setBudget(Number(event.target.value) as Budget)}>
                {budgets.map((value) => <option key={value} value={value}>{value} jobs</option>)}
              </select><ChevronDown size={14} />
            </label>
            <Button onClick={startScan} disabled={busy || isScanning || !dashboard}>{isScanning ? <LoaderCircle className="spin" size={17} /> : <ScanLine size={17} />}
              {isScanning ? "Scanning" : "Scan jobs"}</Button>
          </div>
        </div>
      </div>
    </header>
    <main className="shell">
      <nav className="nav" aria-label="Workspace">
        {views.map(({ id, title, icon: Icon }) => <button key={id} onClick={() => setView(id)}
          aria-current={view === id ? "page" : undefined}><Icon size={17} /><span>{title}</span></button>)}
      </nav>
      <div className="page-heading">
        {view === "today" && <div className="date"><CalendarDays size={16} /> {date}</div>}
        <h1>{title}</h1>
      </div>
      {scan && scan.phase !== "idle" && <div className={`scan-banner ${scan.phase === "error" ? "notice" : ""}`} role={scan.phase === "error" ? "alert" : "status"}>
        {isScanning ? <LoaderCircle size={17} className="spin" /> : scan.phase === "error" ? <CircleAlert size={17} /> : <CheckCheck size={17} />}
        <div><strong>{scan.phase === "backlog" ? "Classifying backlog" : scan.phase === "search" ? "Scanning Jobs.cz" : scan.phase === "error" ? "Scan stopped" : "Scan complete"}</strong>
          <span>{scan.message || `${scan.attempted} / ${scan.budget} attempted · ${scan.imported} downloaded · ${scan.classified} classified`}</span></div>
      </div>}
      {error && <div className="notice global-notice" role="alert"><CircleAlert size={17} /><span>{error}</span><Button variant="ghost" size="small" onClick={() => setError("")}>Dismiss</Button></div>}
      {dashboard?.git.pending && dashboard.git.error && <div className="notice global-notice" role="alert">
        <CircleAlert size={17} /><span>Saved locally. Git commit pending. {dashboard.git.error}</span>
        <Button variant="outline" size="small" disabled={busy} onClick={() => void perform("/git/retry", "POST")}>Retry commit</Button>
      </div>}
      {!dashboard ? <p className="info-line"><LoaderCircle size={17} className="spin" /> Loading JobFinder</p> : view === "settings"
        ? <Settings settings={dashboard.settings} availableCvs={dashboard.availableCvs} primaryCv={dashboard.primaryCv}
          primaryCvWarning={dashboard.primaryCvWarning} perform={perform} refresh={refresh} busy={busy} />
        : view === "applications"
        ? <SentApplications groups={dashboard.sentApplications} timezone={dashboard.settings.timezone} perform={perform} busy={busy} />
        : <div className="workspace">
          <div className="work-column">
            <div className="work-heading"><h2>{mode === "apply" ? "Job Applying" : mode === "done" ? "Daily summary" : "Job Tinder"}</h2>
              <span className="pill">{mode === "apply" ? `${applications.length} in queue` : mode === "done" ? "Goals complete" : `${dashboard.review.length} ready to review`}</span>
            </div>
            {mode === "apply" ? application
              ? <ApplicationCard key={application.job.id} {...application} profile={profile}
                availableCvs={dashboard.availableCvs} busy={busy} perform={perform} />
              : <Empty kind="apply" title="No applications queued" text="Swipe right on a job to add it to your application queue."
                action={<Button variant="outline" onClick={() => setView("review")}>Open Job Tinder</Button>} />
              : mode === "done" ? <Empty kind="done" title="Daily goals complete" text="You’ve met today’s application and swipe goals."
                action={<Button variant="outline" onClick={() => setView("review")}>Keep reviewing</Button>} />
              : review ? <ReviewCard key={review.id} job={review} perform={perform} busy={busy} />
                : <Empty title={isScanning ? "Looking for jobs" : "No jobs to review yet"}
                  text={isScanning ? "New cards will appear as soon as Codex finishes classifying them." : "Scan Jobs.cz to find postings that match your saved search."}
                  action={<Button onClick={startScan} disabled={busy || isScanning}><ScanLine size={17} /> Scan jobs</Button>} />}
          </div>
          <aside className="side-column">
            <section className="goals card">
              <div className="goals-heading"><span className="goals-icon"><Target size={19} /></span><h2>Daily goals</h2></div>
              <div className="goal">
                <div><span><BriefcaseBusiness size={16} /> Applications</span><strong>{dashboard.today.applied} <small>/ {dashboard.settings.dailyApplications}</small></strong></div>
                <Progress value={dashboard.today.applied} goal={dashboard.settings.dailyApplications} label="Daily applications progress" />
              </div>
              <div className="goal">
                <div><span><Layers3 size={16} /> Swipes</span><strong>{dashboard.today.swiped} <small>/ {dashboard.settings.dailySwipes}</small></strong></div>
                <Progress value={dashboard.today.swiped} goal={dashboard.settings.dailySwipes} label="Daily swipes progress" />
              </div>
              <button className="goal-settings" onClick={() => setView("settings")}><Settings2 size={15} /> Edit goals</button>
            </section>
            {dashboard.needsDetails.length > 0 && <NeedsDetails jobs={dashboard.needsDetails} perform={perform} />}
          </aside>
        </div>}
    </main>
  </>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
