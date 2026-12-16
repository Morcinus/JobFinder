import { ArrowUpRight, CircleCheck, FolderGit2, Sparkles } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { Dashboard, Model, Preferences, Settings as Values } from "../shared/domain";
import { api, type Perform, type Refresh } from "./api";
import { CvSettings } from "./cvs";
import { Button } from "./ui";

const profileFields = ["Full name", "Email", "Phone", "Portfolio", "LinkedIn", "Location"];

function SearchPreview({ value }: { value: string }) {
  try {
    const url = new URL(value);
    if (!["jobs.cz", "www.jobs.cz"].includes(url.hostname)) return null;
    const keywords = [...url.searchParams].filter(([key]) => /^(?:q|keywords)(?:\[\d*\])?$/.test(key))
      .map(([, keyword]) => keyword);
    const place = url.pathname.split("/").filter(Boolean).slice(1).map((part) => decodeURIComponent(part).replaceAll("-", " ")).join(" / ");
    const radius = url.searchParams.get("locality[radius]");
    return <div className="search-preview">
      <span>{place || "All locations"}{radius !== null ? ` · ${radius} km radius` : ""}</span>
      {keywords.map((keyword, index) => <span className="pill" key={index}>{keyword}</span>)}
    </div>;
  } catch { return null; }
}

export function Settings({ settings, availableCvs, primaryCv, primaryCvWarning, perform, refresh, busy }: {
  settings: Values; availableCvs: Dashboard["availableCvs"]; primaryCv: Dashboard["primaryCv"]; primaryCvWarning?: string;
  perform: Perform; refresh: Refresh; busy: boolean;
}) {
  const [values, setValues] = useState(settings);
  const [models, setModels] = useState<Model[]>();
  const [modelError, setModelError] = useState("");
  const [preferences, setPreferences] = useState<Preferences>();
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  function loadModels() {
    setModelError("");
    void api<Model[]>("/models").then(setModels).catch((failure: Error) => setModelError(failure.message));
  }
  useEffect(() => {
    loadModels();
    void api<Preferences>("/preferences").then(setPreferences).catch((failure: Error) => setError(failure.message));
  }, []);

  async function saveSettings(event: FormEvent) {
    event.preventDefault();
    setSaved("");
    if (await perform("/settings", "PUT", values)) setSaved("Settings saved.");
  }
  useEffect(() => {
    if (saved === "Settings saved.") setValues(settings);
  }, [saved, settings]);

  async function savePreferences(event: FormEvent<HTMLFormElement>, content: Partial<Preferences>, confirmation: string) {
    event.preventDefault();
    setSaving(true);
    setSaved("");
    setError("");
    try {
      await api("/preferences", "PUT", content);
      setSaved(confirmation);
      refresh();
    } catch (failure) { setError((failure as Error).message); }
    finally { setSaving(false); }
  }

  return <div className="settings-stack">
    {saved && <p className="success-line" role="status"><CircleCheck size={17} /> {saved}</p>}
    {error && <p className="notice" role="alert">{error}</p>}
    <form className="card settings-card" onSubmit={(event) => void saveSettings(event)}>
      <div className="section-title"><h2>Search and goals</h2><Button variant="ghost" size="small" asChild><a href={settings.searchUrl} target="_blank" rel="noopener noreferrer">Open Jobs.cz <ArrowUpRight size={15} /></a></Button></div>
      <label>Jobs.cz search URL<input value={values.searchUrl} onChange={(event) => { setSaved(""); setValues({ ...values, searchUrl: event.target.value }); }} required /></label>
      <p className="help">Set your filters on Jobs.cz, then paste the search results URL.</p>
      <SearchPreview value={values.searchUrl} />
      <div className="settings-fields">
        <label>Daily applications<input type="number" min={1} max={1000} value={values.dailyApplications || ""}
          onChange={(event) => { setSaved(""); setValues({ ...values, dailyApplications: Number(event.target.value) }); }} required /></label>
        <label>Daily swipes<input type="number" min={1} max={1000} value={values.dailySwipes || ""}
          onChange={(event) => { setSaved(""); setValues({ ...values, dailySwipes: Number(event.target.value) }); }} required /></label>
        <label>Timezone<input value={values.timezone} onChange={(event) => { setSaved(""); setValues({ ...values, timezone: event.target.value }); }} required /></label>
      </div>
      <label>Classification model<select value={values.classificationModel ?? ""}
        onChange={(event) => { setSaved(""); setValues({ ...values, classificationModel: event.target.value || null }); }}>
        <option value="">Codex default</option>
        {values.classificationModel && !models?.some((model) => model.id === values.classificationModel)
          && <option value={values.classificationModel}>{values.classificationModel}</option>}
        {models?.map((model) => <option value={model.id} key={model.id}>{model.name}</option>)}
      </select></label>
      {modelError && <div className="info-line"><Sparkles size={16} /><span>{modelError}</span>
        <Button size="small" variant="outline" onClick={loadModels}>Reload models</Button></div>}
      <div className="button-row"><Button type="submit" disabled={busy}>Save settings</Button></div>
    </form>

    <CvSettings {...{ availableCvs, primaryCv, primaryCvWarning, perform, refresh, busy }} />

    {preferences && <>
      <form className="card settings-card" onSubmit={(event) => void savePreferences(event, { markdown: preferences.markdown }, "Preferences saved.")}>
        <h2>Ranking preferences</h2>
        <label>Preferences Markdown<textarea className="code-input" value={preferences.markdown} rows={11}
          onChange={(event) => setPreferences({ ...preferences, markdown: event.target.value })} /></label>
        <div className="button-row"><Button type="submit" disabled={saving}><FolderGit2 size={16} /> Save preferences</Button></div>
      </form>
      <form className="card settings-card" onSubmit={(event) => void savePreferences(event, { coverLetter: preferences.coverLetter }, "Cover letter template saved.")}>
        <h2>Cover letter template</h2>
        <p className="help">Use <code>{"{{company}}"}</code>, <code>{"{{position}}"}</code>, <code>{"{{choose: A | B}}"}</code>, <code>{"{{optional: text}}"}</code>, or <code>{"{{tailor: instruction}}"}</code>.</p>
        <label>Cover letter Markdown<textarea className="code-input" value={preferences.coverLetter} rows={14}
          onChange={(event) => setPreferences({ ...preferences, coverLetter: event.target.value })} required /></label>
        <div className="button-row"><Button type="submit" disabled={saving}><FolderGit2 size={16} /> Save template</Button></div>
      </form>
      <form className="card settings-card" onSubmit={(event) => void savePreferences(event, { profile: preferences.profile }, "Private profile saved.")}>
        <h2>Private profile</h2>
        <p className="help">Codex uses these details to prepare your applications. This profile stays out of Git.</p>
        <div className="field-grid">
          {[...new Set([...profileFields, ...Object.keys(preferences.profile.fields)])].map((field) => <label key={field}>{field}
            <input value={preferences.profile.fields[field] ?? ""} onChange={(event) => setPreferences({
              ...preferences, profile: { ...preferences.profile, fields: { ...preferences.profile.fields, [field]: event.target.value } },
            })} /></label>)}
        </div>
        <label>Background<textarea value={preferences.profile.background} rows={5} placeholder="Experience, skills, accomplishments, and facts Codex can use."
          onChange={(event) => setPreferences({ ...preferences, profile: { ...preferences.profile, background: event.target.value } })} /></label>
        <div className="button-row"><Button type="submit" disabled={saving}>Save private profile</Button></div>
      </form>
    </>}
  </div>;
}
